/** CALayer/Foundation operations used by Music's original overlay methods. */
export function installLayers(objc) {
  const rt = objc.runtime, x = index => rt.cpu.get_x(index);
  // Native help layout temporarily disables implicit animations. Transactions
  // inherit their parent's settings and restore them at commit; default values
  // are read from QuartzCore (false and 0.25 seconds).
  const transactions = [{ disableActions: false, duration: 0.25, timingFunction: 'default' }];
  const timingName = rt.allocate(8);
  rt.view.setBigUint64(rt.offset(timingName, 8), objc.object('NSString', 'easeOut'), true);
  rt.bindData('_kCAMediaTimingFunctionEaseOut', timingName);
  objc.on('CAMediaTimingFunction.class', 'functionWithName:', (_, [name]) => objc.autoreleasedObject('CAMediaTimingFunction', objc.string(name)));
  objc.on('CATransaction.class', 'setAnimationTimingFunction:', (_, [value]) => { transactions.at(-1).timingFunction = value ? objc.get(value).value : 'default'; });
  objc.on('CATransaction.class', 'begin', () => { transactions.push({ ...transactions.at(-1) }); });
  objc.on('CATransaction.class', 'commit', () => { if (transactions.length > 1) transactions.pop(); });
  objc.on('CATransaction.class', 'disableActions', () => transactions.at(-1).disableActions ? 1n : 0n);
  objc.on('CATransaction.class', 'setDisableActions:', (_, [value]) => { transactions.at(-1).disableActions = value !== 0n; });
  objc.on('CATransaction.class', 'animationDuration', () => { rt.writeFloat(transactions.at(-1).duration, 0, true); });
  objc.on('CATransaction.class', 'setAnimationDuration:', () => { transactions.at(-1).duration = rt.readFloat(0, true); });
  objc.on('CATransaction.class', 'flush', () => {
    // The browser compositor reads these layer properties on the next frame.
    // Resolve pending layout now, as QuartzCore does when help requests a flush.
    for (const record of objc.objects.values()) {
      if (record.layer && !record.layer.superlayer) objc.layoutLayers(record.pointer);
    }
    if (transactions.length === 1) Object.assign(transactions[0], { disableActions: false, duration: 0.25, timingFunction: 'default' });
  });
  // Imported framework classes have no class_ro_t in Music's own Mach-O.
  // Supply their actual Cocoa inheritance so original ConfigLayer/CATextLayer
  // instances inherit CALayer's factory, geometry and ownership methods.
  for (const [type, superclass] of [['CATextLayer', 'CALayer'], ['CAMetalLayer', 'CALayer'], ['CALayer', 'NSObject'], ['NSArray', 'NSObject'], ['CAConstraint', 'NSObject'], ['CAConstraintLayoutManager', 'NSObject'], ['MTKTextureLoader', 'NSObject']]) {
    const record = objc.get(objc.class(type));
    if (!record.native) record.superclass = superclass;
  }
  const layer = record => {
    if (!record.layer) {
      record.layer = { bounds: [0, 0, 0, 0], position: [0, 0], anchorPoint: [0.5, 0.5], opacity: 1, hidden: false, contents: 0n, sublayers: [], superlayer: 0n, contentsScale: 1, constraints: [], layoutManager: 0n };
      record.dispose = async () => {
        await objc.release(record.layer.contents);
        await objc.release(record.layer.layoutManager);
        for (const constraint of record.layer.constraints) await objc.release(constraint);
        for (const name of ['foregroundColor', 'backgroundColor', 'string', 'font']) await objc.release(record.layer[name] ?? 0n);
        for (const child of record.layer.sublayers) {
          layer(objc.get(child)).superlayer = 0n;
          await objc.release(child);
        }
      };
    }
    return record.layer;
  };
  const kindOf = (pointer, cls) => {
    const expected = objc.get(cls).type;
    for (let type = objc.get(pointer).type; type; type = objc.objects.get(objc.classes.get(type))?.superclass) if (type === expected) return 1;
    return 0;
  };
  rt.bind('_NSClassFromString', () => objc.classes.get(objc.string(x(0))) ?? 0n);
  rt.bind('_objc_opt_class', () => x(0) ? objc.class(objc.get(x(0)).type) : 0n);
  rt.bind('_objc_opt_isKindOfClass', () => x(0) ? kindOf(x(0), x(1)) : 0);
  rt.bind('_objc_enumerationMutation', () => { throw new Error('Collection mutated during fast enumeration'); });
  const array = values => {
    for (const value of values) objc.retain(value);
    const pointer = objc.autoreleasedObject('NSArray', values.slice());
    objc.get(pointer).dispose = async record => { for (const value of record.value) await objc.release(value); };
    return pointer;
  };
  objc.on('NSArray', 'count', record => BigInt(record.value.length));
  for (const selector of ['objectAtIndex:', 'objectAtIndexedSubscript:']) objc.on('NSArray', selector, (record, [index]) => {
    if (index >= BigInt(record.value.length)) throw new RangeError('NSArray index out of bounds');
    return record.value[Number(index)];
  });
  objc.on('NSArray', 'countByEnumeratingWithState:objects:count:', (record, [state, buffer, capacity]) => {
    const offset = rt.offset(state, 64), start = Number(rt.view.getBigUint64(offset, true));
    const count = Math.min(Number(capacity), record.value.length - start);
    if (count <= 0) return 0;
    for (let i = 0; i < count; i++) rt.view.setBigUint64(rt.offset(buffer + BigInt(i * 8), 8), record.value[start + i], true);
    rt.view.setBigUint64(offset, BigInt(start + count), true);
    rt.view.setBigUint64(offset + 8, buffer, true);
    // Immutable snapshots keep their mutation counter in zeroed instance bytes;
    // original objc fast-enumeration code compares that same address each loop.
    rt.view.setBigUint64(offset + 16, record.pointer + 8n, true);
    return count;
  });
  const detach = async record => {
    const state = layer(record), parent = state.superlayer;
    if (!parent) return;
    state.superlayer = 0n;
    const siblings = layer(objc.get(parent)).sublayers;
    siblings.splice(siblings.indexOf(record.pointer), 1);
    await objc.release(record.pointer);
  };
  const attach = async (record, child, index) => {
    const childRecord = objc.get(child), state = layer(record);
    // Retain before removing an old parent: that parent may own the child's
    // final reference. CALayer's parent link itself is non-owning.
    objc.retain(child);
    await detach(childRecord);
    layer(childRecord).superlayer = record.pointer;
    state.sublayers.splice(index ?? state.sublayers.length, 0, child);
  };
  objc.on('CALayer.class', 'layer', async record => {
    let pointer = objc.object(record.type);
    const init = objc.nativeMethods.get(`${record.type}:init`);
    if (init) pointer = await rt.callNestedAsync(init, [pointer, objc.selector('init')]);
    layer(objc.get(pointer));
    return objc.autorelease(pointer);
  });
  objc.on('CALayer', 'init', record => { layer(record); return record.pointer; });
  objc.on('CALayer', 'sublayers', record => array(layer(record).sublayers));
  objc.on('CALayer', 'superlayer', record => layer(record).superlayer);
  objc.on('CALayer', 'addSublayer:', (record, [child]) => attach(record, child));
  objc.on('CALayer', 'insertSublayer:atIndex:', (record, [child, index]) => attach(record, child, Number(index)));
  objc.on('CALayer', 'removeFromSuperlayer', detach);
  objc.on('CALayer', 'contents', record => layer(record).contents);
  objc.on('CALayer', 'setContents:', async (record, [value]) => {
    const state = layer(record), previous = state.contents;
    objc.retain(value); state.contents = value; await objc.release(previous);
  });
  for (const [property, count] of [['bounds', 4], ['position', 2], ['anchorPoint', 2]]) {
    objc.on('CALayer', property, record => { layer(record)[property].forEach((value, index) => rt.writeFloat(value, index, true)); });
    objc.on('CALayer', `set${property[0].toUpperCase()}${property.slice(1)}:`, record => { layer(record)[property] = Array.from({ length: count }, (_, index) => rt.readFloat(index, true)); });
  }
  objc.on('CALayer', 'frame', record => {
    const s = layer(record), [,,w,h] = s.bounds;
    [s.position[0] - s.anchorPoint[0] * w, s.position[1] - s.anchorPoint[1] * h, w, h].forEach((value, index) => rt.writeFloat(value, index, true));
  });
  objc.on('CALayer', 'setFrame:', record => {
    const s = layer(record), [left, bottom, width, height] = Array.from({ length: 4 }, (_, index) => rt.readFloat(index, true));
    s.bounds[2] = width; s.bounds[3] = height;
    s.position = [left + s.anchorPoint[0] * width, bottom + s.anchorPoint[1] * height];
  });
  objc.on('CALayer', 'isHidden', record => layer(record).hidden ? 1 : 0);
  objc.on('CALayer', 'setHidden:', (record, [value]) => { layer(record).hidden = value !== 0n; });
  // Music shows help at opacity 1 with actions disabled, then sets its model
  // opacity to 0 in a 15-second ease-out transaction. Keep presentation opacity
  // separate so the native command fades the overlay instead of hiding it.
  const presentationOpacity = state => {
    const animation = state.opacityAnimation;
    if (!animation) return state.opacity;
    const progress = Math.min(1, Math.max(0, (performance.now() - animation.start) / animation.duration));
    if (progress === 1) { delete state.opacityAnimation; return state.opacity; }
    const [x1, y1, x2, y2] = animation.timingFunction === 'easeOut' ? [0, 0, 0.58, 1] : [0.25, 0.1, 0.25, 1];
    const cubic = (t, a, b) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
    let low = 0, high = 1;
    for (let i = 0; i < 20; i++) { const t = (low + high) / 2; if (cubic(t, x1, x2) < progress) low = t; else high = t; }
    return animation.from + (state.opacity - animation.from) * cubic((low + high) / 2, y1, y2);
  };
  objc.on('CALayer', 'opacity', record => { rt.writeFloat(layer(record).opacity); });
  objc.on('CALayer', 'setOpacity:', record => {
    const state = layer(record), value = rt.readFloat(0, false), transaction = transactions.at(-1);
    if (!transaction.disableActions && transaction.duration > 0 && state.opacity !== value) {
      state.opacityAnimation = { from: presentationOpacity(state), start: performance.now(), duration: transaction.duration * 1000, timingFunction: transaction.timingFunction };
    } else if (transaction.disableActions) delete state.opacityAnimation;
    state.opacity = value;
  });
  for (const [name, double] of [['contentsScale', true]]) {
    objc.on('CALayer', name, record => { rt.writeFloat(layer(record)[name], 0, double); });
    objc.on('CALayer', `set${name[0].toUpperCase()}${name.slice(1)}:`, record => { layer(record)[name] = rt.readFloat(0, double); });
  }

  objc.on('MTKTextureLoader', 'initWithDevice:', (record, [device]) => {
    record.value = { device: objc.retain(device) };
    record.dispose = () => objc.release(record.value.device);
    return record.pointer;
  });
  objc.on('CAConstraintLayoutManager.class', 'layoutManager', record => objc.autoreleasedObject(record.type));
  objc.on('CAConstraint.class', 'constraintWithAttribute:relativeTo:attribute:scale:offset:', (_, [attribute, relativeTo, sourceAttribute]) => objc.autoreleasedObject('CAConstraint', {
    attribute: Number(attribute), relativeTo: objc.string(relativeTo), sourceAttribute: Number(sourceAttribute), scale: rt.readFloat(0, true), offset: rt.readFloat(1, true),
  }));
  objc.on('CALayer', 'addConstraint:', (record, [constraint]) => { layer(record).constraints.push(objc.retain(constraint)); });
  objc.on('CALayer', 'layoutManager', record => layer(record).layoutManager);
  objc.on('CALayer', 'setLayoutManager:', async (record, [manager]) => {
    const state = layer(record), previous = state.layoutManager;
    state.layoutManager = objc.retain(manager); await objc.release(previous);
  });
  for (const name of ['name', 'alignmentMode', 'truncationMode']) {
    objc.on('CALayer', `set${name[0].toUpperCase()}${name.slice(1)}:`, (record, [pointer]) => { layer(record)[name] = pointer ? objc.string(pointer) : null; });
    // The native help command locates its layer by name among all sublayers.
    // Preserve CALayer's copied string value and its nullable getter contract.
    objc.on('CALayer', name, record => layer(record)[name] == null ? 0n : objc.autoreleasedObject('NSString', layer(record)[name]));
  }
  for (const name of ['foregroundColor', 'backgroundColor', 'string', 'font']) {
    objc.on('CALayer', `set${name[0].toUpperCase()}${name.slice(1)}:`, async (record, [pointer]) => {
      const state = layer(record), previous = state[name] ?? 0n;
      state[name] = objc.retain(pointer); await objc.release(previous);
    });
    objc.on('CALayer', name, record => layer(record)[name] ?? 0n);
  }
  objc.on('CALayer', 'setFontSize:', record => { layer(record).fontSize = rt.readFloat(0, true); });
  objc.on('CALayer', 'fontSize', record => { rt.writeFloat(layer(record).fontSize ?? 36, 0, true); });
  const frame = state => [state.position[0] - state.anchorPoint[0] * state.bounds[2], state.position[1] - state.anchorPoint[1] * state.bounds[3], state.bounds[2], state.bounds[3]];
  const attribute = (rect, index) => [rect[0], rect[0] + rect[2] / 2, rect[0] + rect[2], rect[2], rect[1], rect[1] + rect[3] / 2, rect[1] + rect[3], rect[3]][index];
  const layoutChildren = parent => {
    const state = layer(objc.get(parent)), done = new Set(), active = new Set();
    const solve = pointer => {
      if (done.has(pointer)) return;
      if (active.has(pointer)) throw new Error('Cyclic CAConstraint layout');
      active.add(pointer);
      const child = layer(objc.get(pointer)), rect = frame(child), equations = [[], []];
      for (const constraintPointer of child.constraints) {
        const constraint = objc.get(constraintPointer).value;
        let source;
        if (constraint.relativeTo === 'superlayer') source = state.bounds;
        else {
          const sibling = state.sublayers.find(candidate => layer(objc.get(candidate)).name === constraint.relativeTo);
          if (!sibling) continue;
          solve(sibling); source = frame(layer(objc.get(sibling)));
        }
        const axis = constraint.attribute >= 4 ? 1 : 0, kind = constraint.attribute % 4;
        equations[axis].push([kind === 3 ? 0 : 1, [0, 0.5, 1, 1][kind], attribute(source, constraint.sourceAttribute) * constraint.scale + constraint.offset]);
      }
      for (let axis = 0; axis < 2; axis++) {
        const eq = equations[axis];
        if (!eq.length) continue;
        let origin = rect[axis], size = rect[axis + 2];
        const [a,b,c] = eq[0], second = eq.find(([d,e]) => a * e - b * d !== 0);
        if (second) {
          const [d,e,f] = second, determinant = a * e - b * d;
          origin = (c * e - b * f) / determinant; size = (a * f - c * d) / determinant;
        } else if (a) origin = (c - b * size) / a;
        else size = c / b;
        child.bounds[axis + 2] = size; child.position[axis] = origin + child.anchorPoint[axis] * size;
      }
      active.delete(pointer); done.add(pointer); layoutChildren(pointer);
    };
    for (const pointer of state.sublayers) solve(pointer);
  };
  objc.layoutLayers = layoutChildren;
  objc.on('CALayer', 'layoutIfNeeded', record => { layoutChildren(record.pointer); });
  objc.on('CAConstraintLayoutManager', 'layoutSublayersOfLayer:', (_, [pointer]) => { layoutChildren(pointer); });
  objc.layerState = pointer => layer(objc.get(pointer));
  objc.drawLayers = (context, root, width, height, scale = 1) => {
    layoutChildren(root);
    context.save(); context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, width * scale, height * scale);
    // Core Animation layer coordinates are bottom-left here. Bitmap snapshots
    // retain their top-down image storage, so flip each image within its bounds.
    context.setTransform(scale, 0, 0, -scale, 0, height * scale);
    const paint = (pointer, isRoot = false) => {
      const state = layer(objc.get(pointer));
      const opacity = presentationOpacity(state);
      if (state.hidden || opacity <= 0) return;
      context.save(); context.globalAlpha *= opacity;
      if (!isRoot) { const rect = frame(state); context.translate(rect[0], rect[1]); }
      const [left, bottom, w, h] = state.bounds;
      context.translate(-left, -bottom);
      if (state.backgroundColor) {
        const rgba = objc.get(state.backgroundColor).value;
        context.fillStyle = `rgba(${rgba[0] * 255},${rgba[1] * 255},${rgba[2] * 255},${rgba[3]})`;
        context.fillRect(left, bottom, w, h);
      }
      if (state.contents) {
        const image = objc.get(state.contents).value.canvas;
        if (!image) throw new Error('CALayer contents is not a CGImage');
        context.save(); context.translate(left, bottom + h); context.scale(1, -1); context.drawImage(image, 0, 0, w, h); context.restore();
      }
      if (state.string) objc.drawLayerText(context, state);
      for (const child of state.sublayers) paint(child);
      context.restore();
    };
    paint(root, true); context.restore();
  };
}
