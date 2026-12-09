// 녹화된 스트림을 streaming.ts 의 실제 processEvent 에 흘린다.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import ts from 'typescript';
export async function loadProcessEvent(root, tmpDir) {
  let src = fs.readFileSync(path.join(root, 'utils/streaming.ts'), 'utf8') + '\nexport { processEvent as __processEvent };\n';
  let js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  js = js.replace(/import\s*\{[^}]*\}\s*from\s*['"](?:@\/utils|\.)\/api['"];?/, 'const getHeaders = () => ({});')
         .replace(/from\s*['"]\.\/([^'"]+)['"]/g, (_, f) => `from '${pathToFileURL(path.join(root, 'utils', f)).href}'`);
  const out = path.join(tmpDir, `streaming.${process.pid}.${Date.now()}.mjs`); fs.writeFileSync(out, js);
  const log = console.log; console.log = () => {};
  const mod = await import(pathToFileURL(out).href); console.log = log;
  return (t, d, s) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return mod.__processEvent(t, d, s); } finally { console.log = l; console.warn = w; } };
}
export function eventsOf(file) {
  const out = []; let ev = '';
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('event:')) ev = line.slice(6).trim();
    else if (line.startsWith('data:')) { const d = JSON.parse(line.slice(5).trim()); out.push([d.event || ev || d.type || 'unknown', d]); ev = ''; }
  }
  return out;
}
export function replay(processEvent, events) {
  let state = { isConnected: true, isProcessing: true, currentStage: 'connecting', progress: 0, message: 'Connecting...', agents: [] };
  const states = []; let final = null;
  for (const [t, d] of events) { const r = processEvent(t, d, state); state = r.state; states.push(state); if (r.finalMessage) final = r.finalMessage; }
  return { states, final };
}
