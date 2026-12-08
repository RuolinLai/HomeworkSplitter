// 坐标约定：Region 使用"页面视口坐标"——以 PDF 点(pt)为单位、左上角为原点、已应用页面旋转。
// 即 pdf.js 中 page.getViewport({ scale: 1 }) 的坐标系。
export type Region = { page: number; x: number; y: number; w: number; h: number };

export type StrokeTool = 'pen' | 'highlighter';

export type Stroke = {
  tool: StrokeTool;
  color: string;
  size: number;
  // 坐标单位为 InkCanvas 逻辑单位（宽度固定为 INK_WIDTH）
  points: [x: number, y: number, pressure: number][];
};

export type SharedMaterial = {
  id: string;
  label: string;
  regions: Region[];
};

export type Question = {
  id: string;
  label: string; // "5" / "12b"
  regions: Region[]; // 跨页时有多段
  sharedMaterialIds: string[];
  strokes: Stroke[];
  canvasHeight: number;
  done: boolean;
  /** 笔迹坐标是否以整张纸（含题目区）为准。旧数据的笔迹只在题目下方的作答区里。 */
  sheet?: boolean;
};

export type Background = 'blank' | 'lines' | 'grid';

export type ExportSettings = {
  paper: 'letter' | 'a4';
  name: string;
  subject: string;
  date: string;
  newPagePerQuestion: boolean;
  pageNumbers: boolean;
  includeBackground: boolean;
};

export type Assignment = {
  id: string;
  name: string;
  fileId: string; // 原始（或转换后的）PDF 存在 files 表中
  questions: Question[];
  sharedMaterials: SharedMaterial[];
  background: Background;
  exportSettings: ExportSettings;
  createdAt: number;
  updatedAt: number;
};

export const INK_WIDTH = 800;
export const INK_INITIAL_HEIGHT = 1200;
