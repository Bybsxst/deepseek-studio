/**
 * Source acquisition and source CRUD.
 *
 * A source is a configured Git repository, archive URL, or local directory the
 * catalog reads suites from. This module owns everything that touches the
 * `.sources/` storage: adoption of pre-existing checkouts, id selection,
 * clone/archive/download, refresh, removal, and the one record of the
 * acquisition currently in flight, which keeps a checkout probe from racing it.
 */
import { mkdir, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { archiveInstall } from '../scanning/archive.js';
import { gitClone, gitCurrentBranch, gitHead, gitRemoteUrl, gitRemove, gitSetRemoteUrl, gitSync } from '../scanning/git.js';
import { repoName } from '../scanning/manifests.js';
import { deriveSourceIdCandidates, expandHome, sanitizeId, sourceCheckoutDir, sourcesDir } from '../scanning/paths.js';
import { isDirectory, pathExists } from '../scanning/fs-probes.js';
import { canonicalGitUrl } from '../scanning/scan-resolvers.js';
import { qualifiedSourceName } from '../scanning/source-name.js';
import { configuredSourceCheckout } from '../scanning/source-catalog.js';
import { githubCloneUrl, resolveRegion } from './regions.js';
import { resolveSourceKind } from '../../../market-contracts/src/model/types.js';
export class SourceStore {
    context;
    ports;
    headCache = new Map();
    /** The source mutation currently in flight, if any. */
    currentSourceState;
    constructor(context, ports) {
        this.context = context;
        this.ports = ports;
    }
    /**
     * Add a source and acquire it immediately (clone, download, or in-place).
     *
     * Git sources with an already-present checkout whose `origin` matches the
     * input URL are adopted in place — the manual-clone repair path — so no
     * second clone is made and no `-2` suffixed id is invented. Adopted
     * checkouts are never deleted on source removal.
     *
     * One acquisition exists once: a second add for the same URL, branch, and
     * kind is refused instead of cloned again under another id. Every accepted
     * add writes a new row, so a duplicate would leave two rows in the source
     * strip and two checkouts on disk that no reader can tell apart.
     */
    async add(input) {
        return this.context.enqueue(async () => {
            const kind = input.local === true ? 'local' : resolveSourceKind({ url: input.url, kind: input.kind });
            this.rejectDuplicate(input, kind);
            if (kind === 'git') {
                // Adoption first: a pre-existing checkout with a matching origin URL
                // is registered as-is, skipping the clone entirely.
                const adoptable = await this.findAdoptableCheckout(input.url, deriveSourceIdCandidates(input.url));
                if (adoptable !== undefined) {
                    const source = {
                        id: adoptable,
                        url: input.url,
                        ...(input.branch === undefined ? {} : { branch: input.branch }),
                        kind: 'git',
                        adopted: true
                    };
                    const head = await tryHead(sourceCheckoutDir(this.context.userRoot, adoptable));
                    if (head !== undefined)
                        this.headCache.set(source.id, head);
                    const published = await this.publishSource(source);
                    await this.context.notifyChanged();
                    return published;
                }
            }
            const baseId = await this.pickSourceId(deriveSourceIdCandidates(input.url), kind === 'local');
            const source = {
                id: baseId,
                url: input.url,
                ...(input.branch === undefined ? {} : { branch: input.branch }),
                ...(kind === 'local' ? { local: true } : { kind }),
                ...(input.kind === 'archive' && input.sha256 !== undefined && input.sha256 !== '' ? { sha256: input.sha256 } : {})
            };
            const added = await this.context.changeSources([baseId], async () => {
                let checkout = this.checkoutPath(source);
                if (kind === 'local') {
                    if (!(await isDirectory(checkout)))
                        throw new Error(`local source directory ${checkout} is missing`);
                }
                else {
                    this.beginSourceState(baseId, false);
                    try {
                        const lock = await this.acquire(source);
                        if (lock !== undefined)
                            this.headCache.set(source.id, lock);
                    }
                    catch (error) {
                        this.endSourceState();
                        throw error;
                    }
                }
                // The repo's own manifest names the source; move the checkout along so
                // the registered id and its `.sources/` directory stay coherent. URL
                // derived candidates stay as readable fallbacks before numeric suffixes.
                const named = [...new Set([sanitizeId(await repoName(checkout)), ...deriveSourceIdCandidates(input.url)])];
                const finalId = await this.pickSourceId(named, kind === 'local', kind === 'local' ? undefined : checkout);
                if (kind !== 'local' && finalId !== baseId) {
                    const targetDir = sourceCheckoutDir(this.context.userRoot, finalId);
                    await rename(checkout, targetDir);
                    checkout = targetDir;
                }
                source.id = finalId;
                if (resolveSourceKind(source) === 'git') {
                    const head = await tryHead(checkout);
                    if (head !== undefined)
                        this.headCache.set(source.id, head);
                }
                this.endSourceState();
                return this.publishSource(source);
            });
            await this.context.notifyChanged();
            return added;
        });
    }
    /**
     * Refuse one acquisition the state already holds.
     *
     * The identity is what a source does, not the id it was registered under: a
     * URL-derived id and a manifest-derived id can name the same repository, so
     * the id cannot decide this. The branch is part of it — one repository at two
     * branches is two sources, which is why the branch field exists.
     * @param identity - the URL, branch, and kind an add or an update asks for.
     * @param kind - the kind the caller resolved for that request.
     * @param exceptId - the source editing its own record, which may not collide with itself.
     */
    rejectDuplicate(identity, kind, exceptId) {
        const requested = {
            url: identity.url,
            ...(identity.branch === undefined || identity.branch === '' ? {} : { branch: identity.branch }),
            kind
        };
        const existing = this.context.state.sources.find(source => source.id !== exceptId && sameSourceAcquisition(requested, source));
        if (existing === undefined)
            return;
        throw Object.assign(new Error(`source "${existing.id}" already uses ${identity.url}`), { code: 'source-duplicate' });
    }
    /** Register one unmanaged `.sources/` checkout as a source without touching its files. */
    async adopt(id) {
        return this.context.enqueue(async () => {
            if (this.context.state.sources.some(source => source.id === id))
                throw new Error(`source "${id}" is already registered`);
            // The id becomes one path segment under `.sources/`: only flat safe
            // names qualify. Anything else (separators, `..`, leading dots) could
            // traverse out of the checkouts root and register an outside directory.
            if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || id.includes('..')) {
                throw new Error(`invalid checkout id "${id}" — use letters, digits, dots, dashes, or underscores`);
            }
            const dir = sourceCheckoutDir(this.context.userRoot, id);
            if (!(await isDirectory(dir)))
                throw new Error(`no checkout directory at ${dir}`);
            let source;
            try {
                const origin = await gitRemoteUrl(dir);
                source = { id, url: origin, kind: 'git', adopted: true };
                const head = await tryHead(dir);
                if (head !== undefined)
                    this.headCache.set(id, head);
            }
            catch {
                // Not a git checkout: read it in place, like a local source.
                source = { id, url: dir, local: true, adopted: true };
            }
            const published = await this.publishSource(source);
            await this.context.notifyChanged();
            return published;
        });
    }
    /** Unmanaged `.sources/` checkouts: present on disk, absent from state. */
    async unmanaged() {
        const checkoutRoot = sourcesDir(this.context.userRoot);
        let entries;
        try {
            entries = await readdir(checkoutRoot, { withFileTypes: true });
        }
        catch {
            return [];
        }
        const registered = new Set(this.context.state.sources.map(source => source.id));
        const unmanaged = [];
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || registered.has(entry.name))
                continue;
            const dir = join(checkoutRoot, entry.name);
            try {
                unmanaged.push({ id: entry.name, url: await gitRemoteUrl(dir) });
            }
            catch {
                unmanaged.push({ id: entry.name });
            }
        }
        return unmanaged;
    }
    /** Update source configuration and invalidate the corresponding content identity. */
    async update(sourceId, patch) {
        return this.context.enqueue(async () => {
            const index = this.context.state.sources.findIndex(source => source.id === sourceId);
            const current = this.context.state.sources[index];
            if (current === undefined)
                throw new Error(`unknown source "${sourceId}"`);
            const updated = await this.context.changeSources([sourceId], async () => {
                const next = { ...current, ...patch, id: sourceId };
                // A URL or branch change can point one row at another row's acquisition;
                // the row keeps its own record, so it may only select an unused one.
                this.rejectDuplicate(next, resolveSourceKind(next), sourceId);
                const urlChanged = patch.url !== undefined && patch.url !== current.url;
                if (urlChanged && resolveSourceKind(current) !== 'local' && current.adopted !== true)
                    await gitRemove(sourceCheckoutDir(this.context.userRoot, sourceId));
                if (urlChanged || patch.branch !== undefined)
                    this.headCache.delete(sourceId);
                await this.context.commit({ ...this.context.state, sources: this.context.state.sources.map((source, i) => (i === index ? next : source)) });
                await this.context.snapshots.refreshSources([next]);
                return next;
            });
            await this.context.notifyChanged();
            return updated;
        });
    }
    /** Forget a source, optionally deleting only a plugin-owned checkout. */
    async remove(sourceId, deleteCheckout = false) {
        return this.context.enqueue(async () => {
            await this.context.changeSources([sourceId], async () => {
                this.headCache.delete(sourceId);
                const source = this.context.state.sources.find(entry => entry.id === sourceId);
                await this.context.commit({
                    ...this.context.state,
                    sources: this.context.state.sources.filter(entry => entry.id !== sourceId),
                    installed: Object.fromEntries(Object.entries(this.context.state.installed).filter(([key]) => !key.startsWith(`${sourceId}/`)))
                });
                const externalLocal = source?.local === true && source.url !== sourceCheckoutDir(this.context.userRoot, sourceId);
                if (!externalLocal && deleteCheckout)
                    await gitRemove(sourceCheckoutDir(this.context.userRoot, sourceId));
            });
            await this.context.notifyChanged();
        });
    }
    /** Refresh and re-index requested sources before releasing readers; unrelated sources remain reusable. */
    async refresh(sourceId) {
        return this.context.enqueue(async () => {
            const targets = sourceId === undefined ? this.context.state.sources : this.context.state.sources.filter(source => source.id === sourceId);
            const route = await this.downloadRoute();
            for (const source of targets) {
                await this.context.changeSources([source.id], async () => {
                    await this.refreshCheckout(source, route);
                    await this.context.snapshots.refreshSources([source]);
                });
            }
            await this.context.notifyChanged();
        });
    }
    async publishSource(source) {
        return this.context.changeSources([source.id], async () => {
            await this.context.commit({ ...this.context.state, sources: [...this.context.state.sources, source] });
            await this.context.snapshots.refreshSources([source]);
            return source;
        });
    }
    async refreshCheckout(source, route) {
        const kind = resolveSourceKind(source);
        if (kind === 'local') {
            if (!(await isDirectory(expandHome(source.url))))
                throw new Error(`local source directory ${expandHome(source.url)} is missing`);
            return;
        }
        const checkout = sourceCheckoutDir(this.context.userRoot, source.id);
        this.headCache.delete(source.id);
        if (kind === 'archive') {
            const lock = await this.acquire(source);
            if (lock !== undefined)
                this.headCache.set(source.id, lock);
            return;
        }
        // Adopted working trees stay user-owned: refresh their index without resetting files.
        if (source.adopted === true) {
            const head = await tryHead(checkout);
            if (head !== undefined)
                this.headCache.set(source.id, head);
            return;
        }
        try {
            await gitHead(checkout);
        }
        catch {
            const lock = await this.acquire(source);
            const head = lock ?? (await tryHead(checkout));
            if (head !== undefined)
                this.headCache.set(source.id, head);
            return;
        }
        const branch = source.branch ?? (await gitCurrentBranch(checkout).catch(() => undefined));
        if (source.kind === 'git' || (source.kind === undefined && source.local !== true)) {
            try {
                const routed = githubCloneUrl(route, source.url);
                const origin = await gitRemoteUrl(checkout);
                if (origin !== routed && (origin === source.url || origin === githubCloneUrl('china', source.url)))
                    await gitSetRemoteUrl(checkout, routed);
            }
            catch {
                // Origin reconciliation is best effort; the sync still reports its failure.
            }
        }
        await gitSync(checkout, branch, this.context.git);
        const head = await tryHead(checkout);
        if (head !== undefined)
            this.headCache.set(source.id, head);
    }
    /**
     * The download route one acquisition pass applies to its sources.
     *
     * Reading it resolves the host locale preference, which the host answers by
     * projecting every active profile entry's live configuration. A pass over
     * several sources reads it once and reuses the value, so a refresh's cost
     * follows its work instead of its source count.
     */
    async downloadRoute() {
        return resolveRegion(await this.ports.downloadRegion(), this.ports.localePreference());
    }
    /**
     * Checkout status of one source for the market overview. A mutation owning
     * the source right now short-circuits the probe: a Git read raced against
     * that mutation's checkout would report a half-swapped directory.
     */
    async describeCheckout(source) {
        const inFlight = this.currentSourceState?.sourceId === source.id ? this.currentSourceState : undefined;
        const checkout = this.checkoutPath(source);
        const kind = resolveSourceKind(source);
        let cloned = false;
        let lockCommit;
        let error;
        if (kind === 'local') {
            cloned = await isDirectory(checkout);
            if (!cloned)
                error = `local source directory ${checkout} is missing`;
        }
        else if (kind === 'archive') {
            cloned = await isDirectory(checkout);
            lockCommit = this.headCache.get(source.id);
        }
        else if (inFlight !== undefined) {
            // A mutation owns this source right now: do not race git against its checkout.
            cloned = inFlight.cloned || (await isDirectory(checkout));
        }
        else {
            const cachedHead = this.headCache.get(source.id);
            if (cachedHead !== undefined && (await isDirectory(checkout))) {
                cloned = true;
                lockCommit = cachedHead;
            }
            else {
                try {
                    lockCommit = await gitHead(checkout);
                    cloned = true;
                    this.headCache.set(source.id, lockCommit);
                }
                catch {
                    // Not cloned yet or a broken checkout; refresh reports the actionable error.
                }
            }
        }
        return { cloned, ...(lockCommit === undefined ? {} : { lockCommit }), ...(error === undefined ? {} : { error }) };
    }
    /** Per-source rows of the market overview for one user-dimension snapshot. */
    async overviewRows(snapshot) {
        const rows = [];
        for (const source of snapshot.sources) {
            const status = await this.describeCheckout(source);
            const sourceSuites = snapshot.suites.filter(suite => suite.sourceId === source.id);
            const scanNotes = snapshot.scanNotes?.[source.id];
            // A display name only: the id stays the key the state and every resource id use.
            const displayName = qualifiedSourceName(source, sourceSuites);
            rows.push({
                id: source.id,
                ...(displayName === undefined ? {} : { displayName }),
                url: source.url,
                ...(source.branch === undefined ? {} : { branch: source.branch }),
                ...(source.local === true ? { local: true } : {}),
                kind: resolveSourceKind(source),
                ...(source.adopted === true ? { adopted: true } : {}),
                cloned: status.cloned,
                ...(status.lockCommit === undefined ? {} : { lockCommit: status.lockCommit }),
                ...(status.error === undefined ? {} : { error: status.error }),
                ...(scanNotes === undefined ? {} : { scanNotes }),
                suiteIds: sourceSuites.map(suite => suite.id)
            });
        }
        return rows;
    }
    /**
     * Acquire one source's content by kind: clone (git), download+extract
     * (archive), or an in-place existence check (local). Returns a lock value
     * when the acquisition yields one (archive SHA-256, tarball fallback
     * digest); git HEAD is read separately by the callers.
     */
    async acquire(source) {
        return this.context.changeSources([source.id], async () => {
            const kind = resolveSourceKind(source);
            if (kind === 'local') {
                if (!(await isDirectory(expandHome(source.url))))
                    throw new Error(`local source directory ${expandHome(source.url)} is missing`);
                return undefined;
            }
            const checkout = sourceCheckoutDir(this.context.userRoot, source.id);
            await mkdir(sourcesDir(this.context.userRoot), { recursive: true });
            if (kind === 'archive') {
                const { sha256 } = await archiveInstall(source.url, checkout, {
                    ...(source.sha256 === undefined ? {} : { sha256: source.sha256 }),
                    ...(this.context.git.timeoutMs === undefined ? {} : { timeoutMs: this.context.git.timeoutMs }),
                    ...(this.context.git.allowHttpArchives === true ? { allowHttp: true } : {})
                });
                return sha256;
            }
            try {
                // The region routes github.com clones through the China mirror prefix;
                // the proxied URL becomes `origin`, so refreshes follow the same route.
                await gitClone(githubCloneUrl(await this.downloadRoute(), source.url), source.branch, checkout, this.context.git);
                return undefined;
            }
            catch (error) {
                if (this.context.git.fallbackTarball !== true)
                    throw error;
                const tarballUrl = codeloadTarballUrl(source.url, source.branch);
                if (tarballUrl === undefined)
                    throw error;
                // The codeload URL ends in a branch path, not `.tar.gz`, so the format
                // must be stated explicitly — extension detection cannot see it.
                const { sha256 } = await archiveInstall(tarballUrl, checkout, {
                    ...(this.context.git.timeoutMs === undefined ? {} : { timeoutMs: this.context.git.timeoutMs }),
                    format: 'targz'
                });
                return sha256;
            }
        });
    }
    /** The filesystem location of one source. */
    checkoutPath(source) {
        return configuredSourceCheckout(source, this.context.userRoot).checkout;
    }
    /** The last HEAD this store observed for one source, when it cached one. */
    knownHead(sourceId) {
        return this.headCache.get(sourceId);
    }
    /**
     * First candidate id whose `.sources/` checkout already exists and whose
     * `origin` remote matches the input URL (canonical-form equality) — the
     * signature of a manual clone of the very same repository. Registered ids
     * and checkouts of differently-origined directories never adopt.
     */
    async findAdoptableCheckout(url, candidates) {
        const registered = new Set(this.context.state.sources.map(source => source.id));
        for (const candidate of candidates) {
            if (registered.has(candidate))
                continue;
            const dir = sourceCheckoutDir(this.context.userRoot, candidate);
            if (!(await isDirectory(dir)))
                continue;
            let origin;
            try {
                origin = await gitRemoteUrl(dir);
            }
            catch {
                continue;
            }
            if (origin !== '' && canonicalGitUrl(origin) === canonicalGitUrl(url))
                return candidate;
        }
        return undefined;
    }
    /**
     * First candidate id not claimed by a registered source; for git candidates
     * the checkout directory must also be free, so a stale or foreign directory
     * under `.sources/` is never cloned over (it would fail `git clone` with a
     * confusing "destination exists" error). `ownedCheckout` marks the directory
     * the in-flight mutation already controls, keeping a rename onto it legal.
     * Local sources skip the disk check: they read their own path in place and
     * never occupy `.sources/`.
     */
    async pickSourceId(candidates, skipDisk, ownedCheckout) {
        const free = async (id) => {
            if (this.context.state.sources.some(source => source.id === id))
                return false;
            if (skipDisk)
                return true;
            const dir = sourceCheckoutDir(this.context.userRoot, id);
            return dir === ownedCheckout || !(await pathExists(dir));
        };
        for (const candidate of candidates) {
            if (await free(candidate))
                return candidate;
        }
        for (let suffix = 2;; suffix++) {
            const candidate = `${candidates[0]}-${suffix}`;
            if (await free(candidate))
                return candidate;
        }
    }
    /** Record the acquisition this store currently owns. */
    beginSourceState(sourceId, cloned) {
        this.currentSourceState = { sourceId, cloned };
    }
    /** Release the in-flight record once the acquisition settled. */
    endSourceState() {
        this.currentSourceState = undefined;
    }
}
/**
 * Whether one requested acquisition names the source a registered row holds.
 *
 * URLs arrive in several dialects for one repository (`git@host:owner/repo.git`,
 * a trailing slash, a mirror prefix), so Git rows compare in canonical form. A
 * local source is a directory and an archive is a document, so those compare as
 * the normalized path and the trimmed URL they already are.
 */
function sameSourceAcquisition(identity, source) {
    const kind = resolveSourceKind(source);
    if (kind !== identity.kind)
        return false;
    if ((identity.branch ?? '') !== (source.branch ?? ''))
        return false;
    if (kind === 'local')
        return expandHome(identity.url) === expandHome(source.url);
    if (kind === 'git')
        return canonicalGitUrl(identity.url) === canonicalGitUrl(source.url);
    return identity.url.trim() === source.url.trim();
}
/** Read a checkout's HEAD when it is a Git repository. */
export async function tryHead(dir) {
    try {
        return await gitHead(dir);
    }
    catch {
        return undefined;
    }
}
/**
 * The codeload tarball URL of a GitHub repository, or undefined for any
 * other host. `https://github.com/<owner>/<repo>` maps to
 * `https://codeload.github.com/<owner>/<repo>/tar.gz/refs/heads/<branch>`
 * (or `/tar.gz/HEAD` for the default branch) — the git-protocol fallback
 * when a clone cannot get through but plain HTTPS file download can.
 */
export function codeloadTarballUrl(url, branch) {
    const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
    if (match === null)
        return undefined;
    const [, owner, repo] = match;
    return `https://codeload.github.com/${owner}/${repo}/tar.gz/${branch === undefined ? 'HEAD' : `refs/heads/${branch}`}`;
}
