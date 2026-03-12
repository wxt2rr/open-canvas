import { applyOperation, revertOperation, createFabricObjectFromNode } from '/packages/fabric-adapter/adapter.js'

const canvas = new fabric.Canvas('canvas', {
  preserveObjectStacking: true,
  selection: true,
});

const history = { stack: [], offset: -1 };

function pushHistory(op) {
  history.stack = history.stack.slice(0, history.offset + 1);
  history.stack.push(op);
  history.offset++;
}

function undo() {
  if (history.offset < 0) return;
  const op = history.stack[history.offset];
  revertOperation(canvas, op);
  history.offset--;
}

function redo() {
  if (history.offset + 1 >= history.stack.length) return;
  const op = history.stack[history.offset + 1];
  applyOperation(canvas, op);
  history.offset++;
}

document.getElementById('tool-rect').onclick = () => {
  const node = { id: genId(), type: 'Rect', transform: { x: 100, y: 100 }, size: { width: 160, height: 120 }, style: { fill: '#cce5ff' } };
  const op = { type: 'add_node', payload: { node } };
  applyOperation(canvas, op);
  pushHistory(op);
};

document.getElementById('tool-ellipse').onclick = () => {
  const node = { id: genId(), type: 'Ellipse', transform: { x: 300, y: 180 }, size: { width: 160, height: 120 }, style: { fill: '#ffe5cc' } };
  const op = { type: 'add_node', payload: { node } };
  applyOperation(canvas, op);
  pushHistory(op);
};

document.getElementById('tool-text').onclick = () => {
  const node = { id: genId(), type: 'Text', transform: { x: 500, y: 120 }, text: 'Hello', style: { fontSize: 28, fill: '#222' } };
  const op = { type: 'add_node', payload: { node } };
  applyOperation(canvas, op);
  pushHistory(op);
};

document.getElementById('tool-image').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const dataUrl = await fileToDataUrl(file);
  const res = await fetch('/assets/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl, mime: file.type }) });
  const { assetId } = await res.json();
  const op = { type: 'place_asset', payload: { id: assetId, x: 200, y: 200, width: 256, height: 256, nodeId: genId() } };
  applyOperation(canvas, op);
  pushHistory(op);
});

document.getElementById('tool-undo').onclick = undo;
document.getElementById('tool-redo').onclick = redo;

document.getElementById('tool-export-png').onclick = () => {
  const url = canvas.toDataURL({ format: 'png', multiplier: 2 });
  download('canvas.png', url);
};

document.getElementById('tool-export-svg').onclick = () => {
  const svg = canvas.toSVG();
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  download('canvas.svg', url);
};

document.getElementById('ai-run').onclick = async () => {
  const prompt = document.getElementById('ai-prompt').value.trim();
  const status = document.getElementById('ai-status');
  status.textContent = '运行中…';
  try {
    const resp = await fetch('/agents/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, context: collectContext() }) });
    const data = await resp.json();
    const ops = data.operations || [];
    for (const op of ops) {
      applyOperation(canvas, op);
      pushHistory(op);
    }
    status.textContent = data.explanation || '完成';
  } catch (e) {
    status.textContent = '失败：' + e.message;
  }
};

function collectContext() {
  const active = canvas.getActiveObjects();
  const selection = active.map(o => ({ id: o.customId, bbox: o.getBoundingRect(true, true) }));
  return { selection, page: { width: canvas.getWidth(), height: canvas.getHeight() } };
}

function genId() { return 'node-' + Math.random().toString(36).slice(2, 8); }

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function download(name, url) {
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
}
