// The open sheet goes with a finger that pulls its top down, and closes once pulled far enough.

const CLOSE_AFTER_PX = 64;

export function closeOnSwipeDown(sheet: HTMLElement, top: HTMLElement, close: () => void): void {
  let from: number | null = null;

  top.addEventListener('pointerdown', (event) => {
    // Only a narrow screen draws the panel over the app; a wide one has it in a column, open or not.
    const isSheet = getComputedStyle(sheet).position === 'absolute';
    if (!isSheet || !sheet.classList.contains('panel-open')) return;
    // A button's icon is pressed as the button.
    if (event.target instanceof Element && event.target.closest('button') !== null) return;
    from = event.clientY;
    top.setPointerCapture(event.pointerId);
    sheet.classList.add('panel-dragged');
  });
  top.addEventListener('pointermove', (event) => {
    if (from === null) return;
    sheet.style.transform = `translateY(${String(Math.max(0, event.clientY - from))}px)`;
  });
  const letGo = (event: PointerEvent) => {
    if (from === null) return;
    const far = event.type === 'pointerup' && event.clientY - from > CLOSE_AFTER_PX;
    from = null;
    sheet.classList.remove('panel-dragged');
    sheet.style.transform = '';
    if (far) close();
  };
  top.addEventListener('pointerup', letGo);
  top.addEventListener('pointercancel', letGo);
}
