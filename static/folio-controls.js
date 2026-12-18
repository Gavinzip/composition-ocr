// Preserve the current frame when a surface is reversed before it settles.
window.FolioControls = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const rest = {opacity: 1, transform: 'none'};

  function surface(node, closed = {opacity: 0, transform: 'scale(.96)'}, timings = [220, 165]) {
    let motion;
    function stop() {
      motion?.cancel();
      motion = null;
    }
    function show(open, after = () => {}) {
      const style = getComputedStyle(node);
      const concealed = typeof closed === 'function' ? closed() : closed;
      const from = node.hidden ? concealed : {opacity: style.opacity, transform: style.transform};
      stop();
      node.inert = !open;
      if (reduced.matches) {
        node.hidden = !open;
        after();
        return;
      }
      node.hidden = false;
      const animation = node.animate([from, open ? rest : concealed], {
        duration: timings[open ? 0 : 1],
        easing: open ? 'cubic-bezier(.22,1,.36,1)' : 'cubic-bezier(.4,0,.7,1)',
        fill: 'both',
      });
      motion = animation;
      animation.onfinish = () => {
        if (motion !== animation) return;
        node.hidden = !open;
        stop();
        after();
      };
    }
    return {show, stop};
  }

  function menu(trigger, panel, {axis = 'down', beforeOpen, focusOnOpen, inside = trigger} = {}) {
    let open = false;
    panel.hidden = true;
    const movement = surface(panel, () => ({
      opacity: 0,
      transform: 'translateY('+((typeof axis === 'function' ? axis() : axis) === 'up' ? 5 : -5)+'px) scale(.95)',
    }));
    function set(next, restore = false, settled) {
      if (open === next) return;
      if (next) beforeOpen?.();
      if (next) trigger.closest("#upload-reader")?.querySelectorAll(".control-tray[inert]:not([hidden])").forEach(other=>{
        if (other!==panel) other.getAnimations().forEach(animation=>animation.finish());
      });
      open = next;
      trigger.setAttribute('aria-expanded', String(next));
      if (restore) trigger.focus({preventScroll:true});
      movement.show(next, settled);
      if (next) focusOnOpen?.()?.focus({preventScroll:true});
    }
    trigger.addEventListener('click', () => set(!open, open));
    for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, event => {
      if (open && !inside.contains(event.target) && !panel.contains(event.target)) set(false);
    });
    document.addEventListener('keydown', event => {
      if (open && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        set(false, true);
      }
    }, true);
    return {close: (restore, settled) => set(false, restore, settled)};
  }

  // One highlight follows the row under the pointer or keyboard focus.
  // The selected marker remains on the saved value as the highlight moves.
  function highlight(list, item, selected) {
    const glide = document.createElement('i');
    glide.className = 'choice-highlight';
    glide.setAttribute('aria-hidden', 'true');
    list.prepend(glide);
    function place(row = list.querySelector(selected), animate = true) {
      if (!row) return;
      glide.style.transitionDuration = animate ? '' : '0s';
      glide.style.height = row.offsetHeight+'px';
      glide.style.transform = 'translateY('+row.offsetTop+'px)';
      if (!animate) void glide.offsetHeight;
      glide.style.transitionDuration = '';
    }
    list.addEventListener('pointerover', event => {
      if (event.pointerType !== 'mouse') return;
      const row = event.target.closest(item);
      if (row) place(row);
    });
    list.addEventListener('pointerleave', () => place());
    list.addEventListener('focusin', event => {
      const row = event.target.closest(item);
      if (row) place(row);
    });
    return {glide, place};
  }
  return {menu, highlight, surface};
})();
