export class PublishAttempt extends EventTarget {
  private controller = new AbortController()
  private broadcasting = false
  private miningDifficulty?: number

  get signal() {
    return this.controller.signal
  }

  get difficulty() {
    return this.miningDifficulty
  }

  get canCancel() {
    return !this.broadcasting && !this.signal.aborted
  }

  setDifficulty(difficulty?: number) {
    this.miningDifficulty = difficulty
    this.dispatchEvent(new Event('change'))
  }

  // From here the signed event is committed to delivery and may reach a relay.
  beginBroadcast() {
    this.signal.throwIfAborted()
    this.broadcasting = true
    this.dispatchEvent(new Event('change'))
  }

  cancel() {
    if (!this.canCancel) return false
    this.controller.abort()
    this.dispatchEvent(new Event('cancel'))
    return true
  }

  stopPreparing(error: unknown) {
    if (this.canCancel) this.controller.abort(error)
  }
}
