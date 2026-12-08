// 测试里固定用中文，结果不随电脑的系统语言变化
import { useLangStore } from './i18n';

useLangStore.setState({ lang: 'zh' });
