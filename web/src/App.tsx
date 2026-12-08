import { Answer } from './pages/Answer';
import { Export } from './pages/Export';
import { Segment } from './pages/Segment';
import { Upload } from './pages/Upload';
import { useStore } from './store/useStore';

export function App() {
  const view = useStore((s) => s.view);
  const ready = useStore((s) => !!s.assignment && !!s.doc);
  if (!ready || view === 'home') return <Upload />;
  if (view === 'segment') return <Segment />;
  if (view === 'export') return <Export />;
  return <Answer />;
}
