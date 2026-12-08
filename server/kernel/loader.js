import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineModule, KernelError } from './app.js';

/**
 * 模块清单加载器。
 *
 * modules.json 结构：
 * {
 *   "modules": [
 *     { "name": "deepseek", "file": "./plugins/deepseek.js", "enabled": true, "config": {} }
 *   ]
 * }
 *
 * 支持环境变量覆盖单个模块开关：MODULE_OFF=balance,suggestions
 */
export async function loadManifest(serverDir) {
  const manifestPath = path.join(serverDir, 'modules.json');
  let raw;
  try {
    raw = await fs.readFile(manifestPath, 'utf8');
  } catch {
    throw new KernelError(`未找到模块清单 ${manifestPath}`, { code: 'no-manifest' });
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new KernelError(`modules.json 不是合法 JSON: ${err.message}`, { code: 'bad-manifest' });
  }
  const entries = Array.isArray(parsed?.modules) ? parsed.modules : [];
  if (entries.length === 0) throw new KernelError('modules.json 未声明任何模块');

  const off = new Set(
    String(process.env.MODULE_OFF ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const defs = [];
  for (const entry of entries) {
    if (!entry?.name || !entry?.file) {
      throw new KernelError('modules.json 条目必须含 name 与 file', { code: 'bad-entry' });
    }
    const enabled = entry.enabled !== false && !off.has(entry.name);
    const abs = path.resolve(serverDir, entry.file);
    let mod;
    try {
      mod = await import(pathToFileURL(abs).href);
    } catch (err) {
      throw new KernelError(`模块 ${entry.name} 加载失败: ${err.message}`, { code: 'import-failed' });
    }
    const def = defineModule({
      ...(mod.default ?? mod),
      name: entry.name,
      config: { ...(mod.default?.config ?? {}), ...(entry.config ?? {}) },
      file: entry.file,
      enabled,
    });
    defs.push(def);
  }
  return defs;
}

/** 供 /api/modules 展示的稳定形状（不含函数） */
export function publicModule(record) {
  return {
    name: record.name,
    displayName: record.displayName,
    type: record.type,
    version: record.version,
    description: record.description,
    requires: record.requires,
    core: record.core,
    toggleable: record.toggleable,
    status: record.status,
    error: record.error,
    routes: record.routes,
    mountedAt: record.mountedAt,
  };
}
