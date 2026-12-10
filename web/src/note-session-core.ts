export interface SaveAttempt {
  readonly id: string;
  readonly text: string;
}

/** Tracks the saved version of one active document. Storage and navigation belong to the host. */
export class NoteSaveState {
  private savedText = '';
  private attempt: SaveAttempt | null = null;

  get baseline(): string { return this.savedText; }
  get pending(): SaveAttempt | null { return this.attempt; }

  reset(text: string): void {
    this.savedText = text;
    this.attempt = null;
  }

  begin(id: string, text: string): SaveAttempt | null {
    if (this.attempt) return null;
    this.attempt = { id, text };
    return this.attempt;
  }

  settle(attempt: SaveAttempt, saved: boolean): boolean {
    if (this.attempt !== attempt) return false;
    if (saved) this.savedText = attempt.text;
    this.attempt = null;
    return true;
  }

  isDirty(text: string): boolean {
    return text !== this.savedText;
  }

  leaveAction(text: string): 'wait' | 'confirm' | 'leave' {
    if (this.attempt) return 'wait';
    return this.isDirty(text) ? 'confirm' : 'leave';
  }
}
