export class SurfaceToggleService {
    owner;
    constructor(owner) {
        this.owner = owner;
    }
    async reload() {
        await this.owner.reload();
    }
    currentToggles() {
        return this.owner.currentToggles();
    }
    async set(key, enabled) {
        return this.owner.setSurface(key, enabled);
    }
}
