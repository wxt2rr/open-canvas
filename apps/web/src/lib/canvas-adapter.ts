
export type Operation = { type: string; payload: any; author?: 'user'|'agent'; prev?: any };

export function applyOperation(canvas: any, op: Operation) {
  const t = op.type; const p = op.payload || {};
  const fabric = (window as any).fabric;
  if (t === 'add_node') {
    const node = p.node || {};
    const common = {
      left: node.transform?.x || 0,
      top: node.transform?.y || 0,
      angle: node.transform?.angle || 0,
      scaleX: node.transform?.scaleX || 1,
      scaleY: node.transform?.scaleY || 1,
      selectable: true,
      objectCaching: true,
    };
    let obj: any = null;
    if (node.type === 'Rect') obj = new fabric.Rect({ width: node.size?.width || 100, height: node.size?.height || 80, fill: node.style?.fill || '#cccccc', ...common });
    else if (node.type === 'Ellipse') obj = new fabric.Ellipse({ rx: (node.size?.width || 100)/2, ry: (node.size?.height || 80)/2, fill: node.style?.fill || '#ddeeff', ...common });
    else if (node.type === 'Text') obj = new fabric.Textbox(node.text || '文本', { fontSize: node.style?.fontSize || 24, fill: node.style?.fill || '#222', ...common });
    if (obj) { obj.set('customId', node.id || genId()); canvas.add(obj); canvas.requestRenderAll(); }
  } else if (t === 'update_props') {
    const obj = findById(canvas, p.id); if (obj) { Object.assign(obj, p.props || {}); obj.setCoords(); canvas.requestRenderAll(); }
  } else if (t === 'transform') {
    const obj = findById(canvas, p.id); if (obj) { const { x,y,scaleX,scaleY,angle } = p.transform || {}; if (x!=null) obj.left=x; if (y!=null) obj.top=y; if (scaleX!=null) obj.scaleX=scaleX; if (scaleY!=null) obj.scaleY=scaleY; if (angle!=null) obj.angle=angle; obj.setCoords(); canvas.requestRenderAll(); }
  } else if (t === 'delete_node') { const obj = findById(canvas, p.id); if (obj) canvas.remove(obj); canvas.requestRenderAll(); }
  else if (t === 'place_asset') {
    const { id, x, y, width, height, nodeId } = p;
    if (!id) return;
    const imgEl = new Image();
    imgEl.onload = () => {
      const image = new fabric.Image(imgEl, { left: x || 0, top: y || 0, selectable: true, objectCaching: true });
      if (width && height) image.set({ scaleX: width / imgEl.width, scaleY: height / imgEl.height });
      image.set('customId', nodeId || genId());
      canvas.add(image);
      canvas.requestRenderAll();
    };
    imgEl.crossOrigin = 'anonymous';
    imgEl.src = `/assets/${id}`;
  }
  else if (t === 'replace_asset') {
    const { id, targetId } = p;
    const obj = findById(canvas, targetId);
    if (!obj) return;
    const url = `/assets/${id}`;
    if (typeof (obj as any).setSrc === 'function') {
      (obj as any).setSrc(url, () => { canvas.requestRenderAll(); });
    } else {
      const imgEl = new Image();
      imgEl.onload = () => { (obj as any).setElement(imgEl); canvas.requestRenderAll(); };
      imgEl.crossOrigin = 'anonymous';
      imgEl.src = url;
    }
  }
}

export function findById(canvas: any, id: string) { if (!id) return null; return canvas.getObjects().find((o: any)=>o.customId===id)||null }
export function genId() { return 'node-' + Math.random().toString(36).slice(2,8) }
