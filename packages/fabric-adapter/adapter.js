export function applyOperation(canvas, op) {
  const t = op.type;
  const p = op.payload || {};
  if (t === 'add_node') {
    const node = createFabricObjectFromNode(p.node);
    if (node) {
      canvas.add(node);
      canvas.requestRenderAll();
    }
  } else if (t === 'update_props') {
    const obj = findById(canvas, p.id);
    if (obj) {
      Object.assign(obj, p.props || {});
      obj.setCoords();
      canvas.requestRenderAll();
    }
  } else if (t === 'transform') {
    const obj = findById(canvas, p.id);
    if (obj) {
      const { x, y, scaleX, scaleY, angle } = p.transform || {};
      if (typeof x === 'number') obj.left = x;
      if (typeof y === 'number') obj.top = y;
      if (typeof scaleX === 'number') obj.scaleX = scaleX;
      if (typeof scaleY === 'number') obj.scaleY = scaleY;
      if (typeof angle === 'number') obj.angle = angle;
      obj.setCoords();
      canvas.requestRenderAll();
    }
  } else if (t === 'delete_node') {
    const obj = findById(canvas, p.id);
    if (obj) canvas.remove(obj);
    canvas.requestRenderAll();
  } else if (t === 'place_asset') {
    const { id, x, y, width, height } = p;
    if (typeof id === 'string') {
      const imgEl = new Image();
      imgEl.onload = () => {
        const image = new fabric.Image(imgEl, {
          left: x || 0,
          top: y || 0,
          selectable: true,
          objectCaching: true,
        });
        if (width && height) image.set({ scaleX: width / imgEl.width, scaleY: height / imgEl.height });
        image.set('customId', p.nodeId || `asset-${id}`);
        canvas.add(image);
        canvas.requestRenderAll();
      };
      imgEl.crossOrigin = 'anonymous';
      imgEl.src = `/assets/${id}`;
    }
  } else if (t === 'apply_style') {
    const obj = findById(canvas, p.id);
    if (obj) {
      const style = p.style || {};
      Object.keys(style).forEach(k => obj.set(k, style[k]));
      obj.setCoords();
      canvas.requestRenderAll();
    }
  }
}

export function revertOperation(canvas, op) {
  // Minimal revert for Undo: rely on op.prev when provided
  if (!op.prev) return;
  applyOperation(canvas, { type: op.prev.type, payload: op.prev.payload });
}

export function createFabricObjectFromNode(node) {
  const common = {
    left: node.transform?.x || 0,
    top: node.transform?.y || 0,
    angle: node.transform?.angle || 0,
    scaleX: node.transform?.scaleX || 1,
    scaleY: node.transform?.scaleY || 1,
    selectable: true,
    objectCaching: true,
  };
  let obj = null;
  if (node.type === 'Rect') {
    obj = new fabric.Rect({ width: node.size?.width || 100, height: node.size?.height || 80, fill: node.style?.fill || '#cccccc', stroke: node.style?.stroke || '#333', strokeWidth: node.style?.strokeWidth || 1, ...common });
  } else if (node.type === 'Ellipse') {
    obj = new fabric.Ellipse({ rx: (node.size?.width || 100) / 2, ry: (node.size?.height || 80) / 2, fill: node.style?.fill || '#ddeeff', stroke: node.style?.stroke || '#333', strokeWidth: node.style?.strokeWidth || 1, ...common });
  } else if (node.type === 'Text') {
    obj = new fabric.Textbox(node.text || '文本', { fontSize: node.style?.fontSize || 24, fill: node.style?.fill || '#222', ...common });
  } else if (node.type === 'Image' && node.assetId) {
    // Defer image load via place_asset op
    obj = null;
  }
  if (obj) obj.set('customId', node.id || genId());
  return obj;
}

export function findById(canvas, id) {
  if (!id) return null;
  return canvas.getObjects().find(o => o.customId === id) || null;
}

function genId() {
  return 'node-' + Math.random().toString(36).slice(2, 8);
}

