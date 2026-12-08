// 桌面版的本地功能（替代网页版的 Node 小服务）：
// - convert_word：Word → PDF（先用 Microsoft Word，再试 LibreOffice）
// - write_file：把导出的 PDF 写到用户选的位置
// - open_path：用系统默认程序打开文件
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request, Response};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 请求头里的文件名/路径用 encodeURIComponent 编码（请求头只能放 ASCII）
fn header(req: &Request<'_>, name: &str) -> Result<String, String> {
    let raw = req
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing header {name}"))?;
    urlencoding::decode(raw).map(|s| s.into_owned()).map_err(|e| e.to_string())
}

fn body(req: &Request<'_>) -> Result<Vec<u8>, String> {
    match req.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("expected binary data".into()),
    }
}

/// 界面语言由前端放在 x-lang 请求头里；没有时用英文
fn is_zh(req: &Request<'_>) -> bool {
    header(req, "x-lang").map(|l| l == "zh").unwrap_or(false)
}

fn hidden(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Microsoft Word 的 COM 接口：另存为 PDF（17 = wdFormatPDF）
fn convert_with_word(input: &Path, output: &Path) -> bool {
    if !cfg!(windows) {
        return false;
    }
    let script = r#"
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open($env:HW_IN, $false, $true)
  $doc.SaveAs2($env:HW_OUT, 17)
  $doc.Close(0)
} finally {
  $word.Quit()
}
"#;
    let ok = hidden(
        Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
            .env("HW_IN", input)
            .env("HW_OUT", output),
    )
    .status()
    .map(|s| s.success())
    .unwrap_or(false);
    ok && output.exists()
}

/// LibreOffice：soffice --headless --convert-to pdf
fn convert_with_libreoffice(input: &Path, out_dir: &Path) -> Option<PathBuf> {
    let expected = out_dir.join(format!("{}.pdf", input.file_stem()?.to_string_lossy()));
    let mut candidates = vec![PathBuf::from("soffice")];
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(base) = std::env::var(var) {
            candidates.push(Path::new(&base).join("LibreOffice").join("program").join("soffice.exe"));
        }
    }
    for exe in candidates {
        let ran = hidden(Command::new(&exe).arg("--headless").arg("--convert-to").arg("pdf").arg("--outdir").arg(out_dir).arg(input))
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ran && expected.exists() {
            return Some(expected);
        }
    }
    None
}

#[tauri::command]
async fn convert_word(request: Request<'_>) -> Result<Response, String> {
    let zh = is_zh(&request);
    let name = header(&request, "x-name")?;
    let data = body(&request)?;
    let ext = Path::new(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| "docx".into());
    if !["doc", "docx", "rtf"].contains(&ext.as_str()) {
        return Err(if zh { "只支持 .doc / .docx / .rtf" } else { "Only .doc / .docx / .rtf files are supported" }.into());
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("homework-{stamp}"));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let result = tauri::async_runtime::spawn_blocking(move || {
        let input = dir.join(format!("input.{ext}"));
        let output = dir.join("output.pdf");
        let res = (|| {
            fs::write(&input, &data).map_err(|e| e.to_string())?;
            let pdf = if convert_with_word(&input, &output) {
                Some(output.clone())
            } else {
                convert_with_libreoffice(&input, &dir)
            };
            match pdf {
                Some(p) => fs::read(p).map_err(|e| e.to_string()),
                None => Err(if zh {
                    "这台电脑上没有找到 Microsoft Word 或 LibreOffice，无法自动转换。请在 Word 里打开文件，选择\u{201c}另存为 → PDF\u{201d}，再上传 PDF。"
                } else {
                    "Neither Microsoft Word nor LibreOffice was found on this computer, so the file can't be converted. Open it in Word, choose \u{201c}Save As → PDF\u{201d}, then upload the PDF."
                }
                .into()),
            }
        })();
        let _ = fs::remove_dir_all(&dir);
        res
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(result))
}

#[tauri::command]
fn write_file(request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "x-path")?;
    fs::write(&path, body(&request)?).map_err(|e| if is_zh(&request) { format!("保存失败：{e}") } else { format!("Saving failed: {e}") })
}

#[tauri::command]
fn open_path(path: String, reveal: bool) -> Result<(), String> {
    let mut cmd = Command::new("explorer.exe");
    if reveal {
        cmd.arg(format!("/select,{path}"));
    } else {
        cmd.arg(&path);
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![convert_word, write_file, open_path])
        .run(tauri::generate_context!())
        .expect("failed to start");
}
