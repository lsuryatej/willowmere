import type { Game, GameSystem } from '../game/Game';

export class InputSystem implements GameSystem {
  private activeKeys = new Set<string>();
  private triggers = new Map<string, Array<() => void>>();

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    const active = document.activeElement;
    const isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');

    if (isTyping) {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.fire('enter');
      }
      return;
    }

    if (!this.activeKeys.has(key)) {
      this.activeKeys.add(key);
      this.fire(key);
    }

    // Prevent default scrolling for space / arrows
    if (e.key === ' ' || e.key.startsWith('Arrow')) {
      e.preventDefault();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    this.activeKeys.delete(key);
  };

  isPressed(key: string): boolean {
    return this.activeKeys.has(key.toLowerCase());
  }

  onTrigger(key: string, callback: () => void): () => void {
    const k = key.toLowerCase();
    if (!this.triggers.has(k)) {
      this.triggers.set(k, []);
    }
    this.triggers.get(k)!.push(callback);
    return () => {
      const list = this.triggers.get(k);
      if (list) {
        const idx = list.indexOf(callback);
        if (idx !== -1) list.splice(idx, 1);
      }
    };
  }

  private fire(key: string): void {
    const list = this.triggers.get(key);
    if (list) {
      for (const cb of list) cb();
    }
  }

  update(_dt: number, _game: Game): void {
    // Input is event-driven, nothing to do per tick
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.activeKeys.clear();
    this.triggers.clear();
  }
}
