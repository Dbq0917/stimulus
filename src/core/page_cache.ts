import type { Application } from "./application"

export class PageCache {
  readonly application: Application
  private saved = false

  constructor(application: Application) {
    this.application = application
  }

  get generation(): number {
    return this.application.generation
  }

  cache() {
    if (!this.saved) {
      this.application.suspend()
      this.saved = true
    }
  }

  save() {
    this.cache()
  }

  cacheSnapshot() {
    this.cache()
  }

  restore() {
    if (this.saved) {
      this.application.resume()
      this.saved = false
    }
  }

  resume() {
    this.restore()
  }

  restoreSnapshot() {
    this.restore()
  }
}
