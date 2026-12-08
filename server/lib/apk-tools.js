import { resolveApk, analyzeApk, callApkTool, apkAction, apkJob } from './apk-service.js';

/**
 * APK MCP 工具集：只在请求带 apk_id 时注入。
 * 所有执行都在服务器本地完成，模型拿不到 APK 的真实路径。
 */

const T = {
  info: 'apk_info',
  manifest: 'apk_manifest',
  permissions: 'apk_permissions',
  components: 'apk_components',
  files: 'apk_files',
  read: 'apk_read_file',
  strings: 'apk_strings',
  code: 'apk_search_code',
  cls: 'apk_class',
  native: 'apk_native_libs',
  cert: 'apk_certificates',
  security: 'apk_security',
  smali: 'apk_smali',
  report: 'apk_report',
  workspace: 'apk_workspace',
  browse: 'apk_browse',
  readSrc: 'apk_read_source',
  writeSrc: 'apk_write_source',
  decode: 'apk_decode',
  buildSign: 'apk_build_sign',
  verify: 'apk_verify',
  zip: 'apk_zip',
  merge: 'apk_merge',
  patches: 'apk_apply_patches',
  delSrc: 'apk_delete_source',
  search: 'apk_search_source',
  patchSrc: 'apk_patch_source',
  patchLines: 'apk_patch_lines',
  migrate: 'apk_migrate',
  diff: 'apk_diff',
};

/**
 * 工具实现表。对应 dsh 的 ctx.tools.register：名字就是入口，分发只查一次表，
 * 不存在「清单里有这个名字、分发里没有这个分支」的漂移。
 */
const HANDLERS = new Map();

function register(name, fn) {
  HANDLERS.set(name, fn);
  return fn;
}

export function isApkTool(name) {
  return HANDLERS.has(name);
}

export function apkToolNames() {
  return [...HANDLERS.keys()].sort();
}

export function apkSystemPrompt() {
  return [
    '【APK 逆向环境】用户已上传一个 APK（或 ZIP/分卷包）。你可以调用 apk_* 工具做静态分析与改包，全部在服务器本地完成；你看不到也不应猜测真实文件路径。',
    '',
    '## 总原则',
    '- 只做静态分析。没有证据时明确说“静态分析看不到”，不得声称运行过 APK、抓过包或动态调试。',
    '- 先定位，再下结论。给出类名、方法、权限、组件、文件路径、字符串或证书指纹作为证据。',
    '- 工具调用可以多轮，但每次拿到工具结果都要先用中文说一句进展或发现；全部工具结束后必须给出自然语言结论、证据与下一步建议。不要用工具卡片代替回答。',
    '- 工具输出被截断时，缩小查询范围继续读，不要编造没读到的内容。',
    '',
    '## 分析流程（用户问“做什么 / 接口在哪 / 有没有风险”）',
    '1. 先 apk_info 拿包名、版本、SDK、入口、规模与签名。',
    '2. 按问题选工具：apk_manifest、apk_permissions、apk_components、apk_files、apk_read_file、apk_strings、apk_search_code、apk_class、apk_smali、apk_native_libs、apk_certificates、apk_security。',
    '3. 判断某个 URL/密钥是否真实使用：先 apk_search_code 找引用，再 apk_class / apk_smali 看调用链。',
    '4. 需要完整结论或存档时用 apk_report。',
    '5. 风险结论（导出组件、明文流量、硬编码密钥、危险权限）要说明成立条件，不要直接断言“已被利用”。',
    '',
    '## 改包流程（用户说“改 / 替换 / 去掉 / 汉化 / 改入口 / 改逻辑 / 改字符串”）',
    '1. 先 apk_workspace 看是否已解包；没有 decoded/ 就先 apk_decode。',
    '2. apk_search_source 定位，apk_read_source 读上下文，再用 apk_patch_source（精确替换）或 apk_patch_lines（按行号替换方法体）修改；整文件重写用 apk_write_source。',
    '3. 改完 apk_build_sign 重建并签名，再 apk_verify；报告改了哪个文件、行号、改动内容和验签结果。',
    '4. 用户已授权修改自己上传的样本：不要只给方案或拒绝，直接动手改。',
    '5. 改包会改变签名；默认使用内置 debug 证书，产物在 build/signed.apk。要保留原签名需要用户自己的 keystore（当前未提供）。',
    '',
    '## 功能迁移与版本对比',
    '- 功能迁移：用户追加了另一个 APK 并给出源 APK ID 时，用 apk_migrate 把源 decoded/ 下文件或目录复制到当前 APK；源和目标都要先解包。复制 Smali 类后 Manifest 组件、资源 ID、寄存器/方法引用仍需补齐，不要声称复制一个类就完成整个功能。',
    '- 版本对比：用户想比较两个版本（如旧版 vs 新版）时，用 apk_diff，传 other_id（另一个 APK 的 ID），对比权限、组件、证书、文件与 URL/密钥变化，并解释这些变化可能意味着什么。',
    '',
    '## 长任务',
    '- apk_decode / apk_build_sign / apk_merge / apk_apply_patches 等耗时较长，执行期间系统会向用户显示进度；拿到结果后继续即可，不要重复发起同一任务。',
  ].join('\n');
}

function tool(name, description, properties = {}, required = []) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: { type: 'object', properties, required },
    },
  };
}

export function apkToolSchemas() {
  return [
    tool(T.info, '读取 APK 基本信息和规模：应用名、包名、版本、min/target SDK、入口 Activity、文件大小、SHA-256、dex/类/方法/字符串数量、权限与组件计数、签名版本与证书指纹。分析任何 APK 都先调这个。'),
    tool(T.manifest, '读取解码后的 AndroidManifest.xml 全文（XML 文本）。'),
    tool(T.permissions, '列出 APK 申请的权限，并标注敏感权限（短信、定位、相机、录音、无障碍、安装应用等）。'),
    tool(T.components, '列出 Activity/Service/Receiver/Provider，包含 exported、permission、intent-filter actions。用于找入口、导出组件和攻击面。'),
    tool(T.files, '列出 APK 内部文件，可按路径关键字、扩展名或类型过滤。', {
      query: { type: 'string', description: '路径关键字，例如 res/layout、assets、firebase' },
      ext: { type: 'string', description: '扩展名，例如 .so、.xml、.json、.dex' },
      kind: { type: 'string', enum: ['dex', 'native', 'xml', 'resources', 'asset', 'lib', 'signature', 'other'], description: '文件类型' },
      limit: { type: 'number', description: '最多返回多少条，默认 200，最大 1000' },
    }),
    tool(T.read, '读取 APK 内某个文件。AndroidManifest.xml 自动解码；res 下的二进制 XML 自动转成可读 XML；文本文件直接返回；二进制文件返回类型、大小和 hex 头。', {
      path: { type: 'string', description: 'APK 内路径，例如 AndroidManifest.xml、res/layout/activity_main.xml、assets/config.json' },
    }, ['path']),
    tool(T.strings, '在所有 dex 的字符串常量里搜索。适合找 URL、接口路径、密钥、提示语、类名片段、加密算法名。', {
      query: { type: 'string', description: '大小写不敏感的子串，例如 http、token、AES、登录' },
      limit: { type: 'number', description: '最多返回多少条，默认 300，最大 2000' },
    }),
    tool(T.code, '按关键字搜索类名、方法名与方法签名、字段名。适合定位“谁引用了这个字符串/接口/加密函数”。', {
      query: { type: 'string', description: '关键字，例如 okhttp、encrypt、login、com.example' },
      limit: { type: 'number', description: '最多返回多少条，默认 120，最大 500' },
    }),
    tool(T.cls, '查看单个类的详情：父类、接口、来源文件、方法列表（访问标志、方法名、描述符）和字段列表。', {
      name: { type: 'string', description: '类名，支持 Lcom/example/Foo; 或 com.example.Foo' },
    }, ['name']),
    tool(T.smali, '反汇编单个类的方法为 Smali 文本。适合看关键方法的调用链、字符串引用、加密/网络逻辑。输出有上限，用 method 参数只看某个方法。', {
      name: { type: 'string', description: '类名，支持 Lcom/example/Foo; 或 com.example.Foo' },
      method: { type: 'string', description: '可选：只看方法名或描述符包含该子串的方法，例如 onCreate、encrypt' },
    }, ['name']),
    tool(T.native, '列出 APK 内的 .so 原生库及其 ABI、大小。'),
    tool(T.cert, '读取签名证书：SHA-256/SHA-1/MD5 指纹、Subject、Issuer、序列号、有效期。'),
    tool(T.security, '静态安全体检：签名版本、Manifest 风险标记（debuggable/allowBackup/cleartext）、敏感权限、导出组件、硬编码 URL 与疑似密钥。'),
    tool(T.report, '生成一份完整的 Markdown 逆向分析报告（基本信息、签名、权限、组件、Dex、文件树、安全体检）。用户要报告/存档时调用。'),
    tool(T.workspace, '查看改包工作区状态：是否已解包、文件数量与大小、build 产物、磁盘余量、工具是否就绪。改包前先调这个。'),
    tool(T.browse, '浏览工作区目录的一层内容（目录和文件）。用于定位要编辑的文件；路径相对工作区根。', {
      sub: { type: 'string', description: '工作区子目录，例如 decoded、decoded/res、extracted；留空为根目录' },
    }),
    tool(T.readSrc, '读取工作区里的文本/源码文件。二进制文件会返回 Base64。路径相对工作区根，例如 decoded/AndroidManifest.xml、decoded/smali/com/example/Foo.smali。', {
      path: { type: 'string', description: '工作区相对路径' },
    }, ['path']),
    tool(T.writeSrc, '写入/覆盖工作区文件；自动留 .bak。文本用 encoding=text，二进制用 base64。路径相对工作区根。', {
      path: { type: 'string', description: '工作区相对路径，不能越界' },
      content: { type: 'string', description: '文件内容；二进制时是 Base64' },
      encoding: { type: 'string', enum: ['text', 'base64'], description: '默认 text' },
    }, ['path', 'content']),
    tool(T.decode, '用 apktool 解包当前 APK 到 decoded/：Manifest、资源、Smali、assets。已解包时 force=true 才会覆盖。耗时较长，工具会自动等待任务完成。', {
      force: { type: 'boolean', description: '覆盖已有 decoded/' },
    }),
    tool(T.buildSign, '用 apktool 重建 decoded/ 为 APK，再用 uber-apk-signer 做 zipalign + v1/v2/v3 签名并验签。产物 build/unsigned.apk、build/signed.apk。'),
    tool(T.verify, '对 build/signed.apk 或指定工作区 APK 做 zipalign + apksigner 验签，返回证书指纹和签名方案。', {
      path: { type: 'string', description: '工作区相对路径，默认 build/signed.apk' },
    }),
    tool(T.zip, 'ZIP 工作台：list 列条目；extract 解压上传包到 extracted/；pack 把 extracted/ 或指定目录打包为 build/repacked.zip。XAPK/APKM/APKS 也可解压。', {
      action: { type: 'string', enum: ['list', 'extract', 'pack'], description: '操作类型' },
      force: { type: 'boolean', description: 'extract 时覆盖 extracted/' },
      source: { type: 'string', description: 'pack 的源目录，默认 extracted' },
      name: { type: 'string', description: 'pack 输出文件名，默认 repacked.zip' },
    }, ['action']),
    tool(T.merge, '用 APKEditor 把 XAPK/APKM/APKS 分卷包合并成 build/merged.apk（清理旧签名），再重签为 build/signed.apk。'),
    tool(T.patches, '把 patches/ 里按 APK 内路径放置的文件替换进原 APK，输出 build/patched.apk，再重签为 build/signed.apk（会移除旧签名）。适合 assets/ 等原样文件。'),
    tool(T.search, '在 decoded/ 的 Smali、XML、JSON、txt 等文本文件里全文搜索，返回路径、行号和上下文。改 Smali 前先用它定位类名、方法名、字符串。', {
      query: { type: 'string', description: '类名、方法签名、字符串或代码片段，大小写不敏感' },
      sub: { type: 'string', description: '搜索目录，默认 decoded；可传 decoded/smali' },
      limit: { type: 'number', description: '最多返回多少处，默认 200，最大 500' },
    }, ['query']),
    tool(T.patchSrc, '对工作区文本文件做精确查找替换，适合只改 Smali 里一两行、XML 属性或 JSON 字段，不用重写整个文件。自动留 .bak；改完用 apk_build_sign。', {
      path: { type: 'string', description: '工作区相对路径，如 decoded/smali/com/x/A.smali' },
      find: { type: 'string', description: '要查找的原文，必须与文件内容完全一致（包括缩进和换行）' },
      replace: { type: 'string', description: '替换成的新内容；留空表示删除' },
      all: { type: 'boolean', description: 'true 替换全部匹配，默认只替换第一处' },
    }, ['path', 'find']),
    tool(T.patchLines, '按 1-based 行号替换工作区文本文件的一段，适合 AI 改 Smali 方法体、XML 片段。先 apk_search_source 找行号，再读上下文；自动 .bak；改完用 apk_build_sign。', {
      path: { type: 'string', description: '工作区相对路径' },
      start: { type: 'number', description: '起始行号，从 1 开始' },
      end: { type: 'number', description: '结束行号，包含这一行；只改一行可等于 start' },
      content: { type: 'string', description: '替换进去的新代码，按行写；不需要自己补结尾换行' },
      sha256: { type: 'string', description: '可选：读取时的文件 SHA-256，用于防止文件已被别人改动' },
    }, ['path', 'start', 'end', 'content']),
    tool(T.migrate, '把项目内另一个 APK 已解包的功能文件/目录迁移到当前 APK：复制 Smali 类、assets、res、lib 等。源和目标都要先解包。copy 后仍可能需要补 Manifest 组件与资源引用。', {
      source_id: { type: 'string', description: '源 APK 的 id（项目内追加的 APK）' },
      paths: { type: 'array', items: { type: 'string' }, description: '源 decoded/ 下的相对路径，可传文件或目录，例如 smali/com/example/Feature.smali、assets/feature' },
      dest: { type: 'string', description: '可选目标路径；以 / 结尾表示目录。留空保持原路径' },
      overwrite: { type: 'boolean', description: '目标已存在时是否覆盖，默认 true' },
      sign: { type: 'boolean', description: '复制后是否立即重建 + 签名，默认 false' },
    }, ['source_id', 'paths']),
    tool(T.diff, '对比两个 APK（如旧版 vs 新版）：返回版本、大小、SHA-256、SDK、入口、Dex 规模的变化，以及权限、组件、Manifest 风险标记、证书、文件、URL/密钥的新增与移除。用于回答“这版改了什么/为什么签名变了”。base 默认当前 APK。', {
      other_id: { type: 'string', description: '另一个 APK 的 id（要与当前 APK 对比的那个），通常来自项目里追加的 APK' },
      base_id: { type: 'string', description: '可选：对比基准 APK 的 id，默认当前对话的 APK' },
      limit: { type: 'number', description: '每类差异最多列出多少条，默认 120' },
    }, ['other_id']),
    tool(T.delSrc, '删除工作区里的文件或目录。', {
      path: { type: 'string', description: '工作区相对路径' },
    }, ['path']),
  ];
}

function clip(text, max = 60_000) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}\n…（已截断，共 ${s.length} 字符）` : s;
}

function jsonText(value) {
  return clip(JSON.stringify(value, null, 2));
}

async function waitJob(jobId, onProgress) {
  const startedAt = Date.now();
  for (let i = 0; i < 140; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const j = await apkJob(jobId);
    if (j.status === 'ok') {
      const log = String(j.log || '');
      const tail = log.split('\n').slice(-18).join('\n');
      return `任务完成（${j.action}）\n\n${tail}\n\n结果：\n${jsonText(j.result)}`;
    }
    if (j.status === 'error') {
      const log = String(j.log || '');
      throw new Error(`任务失败（${j.action}）：${j.error || '未知错误'}\n${log.split('\n').slice(-12).join('\n')}`);
    }
    // 运行中：把已耗时和最新一行日志回传，避免长任务在前端看起来像卡死
    if (typeof onProgress === 'function') {
      const secs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      const tail = String(j.log || '').trim().split('\n').filter(Boolean).slice(-1)[0] || '';
      const label = j.action ? ` · ${j.action}` : '';
      const tailPart = tail ? ` · ${tail.slice(0, 160)}` : '';
      try {
        await onProgress(`运行中 ${secs}s${label}${tailPart}`);
      } catch { /* 进度推送失败不影响任务 */ }
    }
  }
  throw new Error('任务超过等待时间，仍在服务器后台运行；可用 apk_workspace 查看状态');
}

async function runJob(apkId, action, extra = {}, onProgress) {
  const started = await apkAction({ id: apkId, action, ...extra });
  if (!started.job) return jsonText(started);
  return waitJob(started.job, onProgress);
}

function asArr(v) {
  return Array.isArray(v) ? v : [];
}

function changeLine(label, baseVal, otherVal) {
  const b = String(baseVal ?? '') || '—';
  const o = String(otherVal ?? '') || '—';
  const mark = b === o ? '' : '（有变化）';
  return `- ${label}：${b} → ${o}${mark}`;
}

function stringListDiff(title, baseList, otherList, limit) {
  const b = new Set(asArr(baseList).map(String));
  const o = new Set(asArr(otherList).map(String));
  const added = [...o].filter((x) => !b.has(x));
  const removed = [...b].filter((x) => !o.has(x));
  if (!added.length && !removed.length) return `### ${title}\n无变化（共 ${b.size} 项）`;
  const lines = [`### ${title}`, `新增 ${added.length} · 移除 ${removed.length}`];
  if (added.length) {
    lines.push('新增：');
    for (const x of added.slice(0, limit)) lines.push(`+ ${x}`);
    if (added.length > limit) lines.push(`…还有 ${added.length - limit} 项未列出`);
  }
  if (removed.length) {
    lines.push('移除：');
    for (const x of removed.slice(0, limit)) lines.push(`- ${x}`);
    if (removed.length > limit) lines.push(`…还有 ${removed.length - limit} 项未列出`);
  }
  return lines.join('\n');
}

function componentNames(componentList, kind) {
  return asArr(componentList?.[kind]).map((c) => c && c.name).filter(Boolean);
}

function exportedNames(detail) {
  const out = [];
  const cl = detail?.componentList || {};
  for (const kind of Object.keys(cl)) {
    for (const c of asArr(cl[kind])) {
      if (c && c.exported === 'true') out.push(`${kind}:${c.name}`);
    }
  }
  return out;
}

function filePaths(detail) {
  return asArr(detail?.files).map((f) => (f && (f.path || f.name)) || '').filter(Boolean);
}

/** 生成两个 APK 的差异报告（Node 侧，基于静态分析摘要）。 */
export function apkDiffText(bd, od, bm, om, limit = 120) {
  const bs = bd?.summary || {};
  const os = od?.summary || {};
  const bsec = bs.security || {};
  const osec = os.security || {};
  const bdex = bs.dex || {};
  const odex = os.dex || {};
  const lines = [];
  lines.push(`# APK 对比：${bm.name || bm.id} → ${om.name || om.id}`);
  lines.push('');
  lines.push('## 基本信息');
  lines.push(changeLine('包名', bs.package, os.package));
  lines.push(changeLine('应用名', bs.label, os.label));
  lines.push(changeLine('版本名', bs.versionName, os.versionName));
  lines.push(changeLine('版本号', bs.versionCode, os.versionCode));
  lines.push(changeLine('minSdk', bs.minSdk, os.minSdk));
  lines.push(changeLine('targetSdk', bs.targetSdk, os.targetSdk));
  lines.push(changeLine('入口 Activity', bs.mainActivity, os.mainActivity));
  lines.push(changeLine('大小(字节)', bs.size, os.size));
  lines.push(changeLine('文件数', bs.fileCount, os.fileCount));
  lines.push(changeLine('Dex 类数', bdex.classes, odex.classes));
  lines.push(changeLine('Dex 方法数', bdex.methods, odex.methods));
  lines.push(changeLine('SHA-256', bs.sha256, os.sha256));
  lines.push('');
  const bc = asArr(bs.certificates)[0]?.sha256 || '';
  const oc = asArr(os.certificates)[0]?.sha256 || '';
  lines.push('## 签名');
  lines.push(bc && bc === oc ? `证书未变化（${bc.slice(0, 16)}…）` : `证书已变化：${bc ? `${bc.slice(0, 16)}…` : '无'} → ${oc ? `${oc.slice(0, 16)}…` : '无'}`);
  lines.push(`签名方案：v1 ${bsec.signed?.v1 ? '是' : '否'}→${osec.signed?.v1 ? '是' : '否'}，v2 ${bsec.signed?.v2 ? '是' : '否'}→${osec.signed?.v2 ? '是' : '否'}，v3 ${bsec.signed?.v3 ? '是' : '否'}→${osec.signed?.v3 ? '是' : '否'}`);
  lines.push('');
  const bf = bsec.manifestFlags || {};
  const of = osec.manifestFlags || {};
  lines.push('## Manifest 风险标记');
  for (const k of ['debuggable', 'allowBackup', 'usesCleartextTraffic', 'networkSecurityConfig', 'extractNativeLibs']) {
    lines.push(changeLine(k, bf[k] ?? '未声明', of[k] ?? '未声明'));
  }
  lines.push('');
  lines.push(stringListDiff('权限变化', bs.permissions, os.permissions, limit));
  lines.push('');
  const allKinds = new Set([...Object.keys(bd?.componentList || {}), ...Object.keys(od?.componentList || {})]);
  lines.push('## 组件变化');
  for (const kind of allKinds) {
    const bN = componentNames(bd?.componentList, kind);
    const oN = componentNames(od?.componentList, kind);
    if (!bN.length && !oN.length) continue;
    const body = stringListDiff(kind, bN, oN, limit).replace(/^### [^\n]*\n/, '');
    lines.push(`### ${kind}\n${body}`);
  }
  lines.push('');
  lines.push(stringListDiff('导出组件', exportedNames(bd), exportedNames(od), limit));
  lines.push('');
  lines.push(stringListDiff('文件变化', filePaths(bd), filePaths(od), limit));
  lines.push('');
  lines.push(stringListDiff('URL', bdex.urls, odex.urls, limit));
  lines.push('');
  lines.push(stringListDiff('疑似密钥/敏感字符串', bdex.secrets, odex.secrets, limit));
  return lines.join('\n');
}

/**
 * 每个工具的实现在下面各自注册。处理函数拿到的是解析过的元数据（meta）与
 * 参数（args），返回值直接作为工具结果文本。
 *
 * 三组：只读分析（走 Python 侧 /tool）、工作区读写（走 /action）、长任务
 * （/action 拿 job 后轮询）。
 */

const ANALYSIS_TOOLS = [
  T.info, T.manifest, T.permissions, T.components, T.files, T.read,
  T.strings, T.code, T.cls, T.native, T.cert, T.security, T.smali, T.report,
];

for (const name of ANALYSIS_TOOLS) {
  register(name, async ({ meta, args }) => String((await callApkTool(meta.path, name, args)) ?? ''));
}

register(T.diff, async ({ apkId, args: a }) => {
  const otherId = String(a.other_id || a.source_id || '').trim();
  const baseId = String(a.base_id || '').trim() || apkId;
  if (!otherId) throw new Error('apk_diff 需要 other_id（另一个 APK 的 ID）');
  if (otherId === baseId) throw new Error('apk_diff 的两个 APK 不能相同');
  const [bm, om] = await Promise.all([resolveApk(baseId), resolveApk(otherId)]);
  if (bm.kind === 'archive' || om.kind === 'archive') {
    throw new Error('压缩包不能直接对比，请先合并或解包为 APK');
  }
  const [bd, od] = await Promise.all([analyzeApk(bm.path), analyzeApk(om.path)]);
  return clip(apkDiffText(bd, od, bm, om, Number(a.limit) || 120), 40_000);
});

register(T.workspace, async ({ apkId }) => jsonText(await apkAction({ id: apkId, action: 'status' })));

register(T.browse, async ({ apkId, args: a }) =>
  jsonText(await apkAction({ id: apkId, action: 'browse', sub: a.sub || '' })));

register(T.readSrc, async ({ apkId, args: a }) => {
  const r = await apkAction({ id: apkId, action: 'read', path: a.path });
  if (r.binary) {
    return `路径：${r.path}\n大小：${r.size} 字节\n二进制文件，Base64 前 8 KB：\n${String(r.base64 || '').slice(0, 8192)}`;
  }
  return `路径：${r.path}\n大小：${r.size} 字节\n\n${clip(r.text, 80_000)}`;
});

register(T.writeSrc, async ({ apkId, args: a }) => {
  const r = await apkAction({
    id: apkId,
    action: 'write',
    path: a.path,
    content: a.content,
    encoding: a.encoding === 'base64' ? 'base64' : 'text',
  });
  return `已写入 ${r.path}，${r.size} 字节，SHA-256 ${r.sha256}`;
});

register(T.delSrc, async ({ apkId, args: a }) => {
  const r = await apkAction({ id: apkId, action: 'delete', path: a.path });
  return `已删除 ${r.path}`;
});

register(T.migrate, async ({ apkId, args: a, onProgress }) => {
  const paths = Array.isArray(a.paths) ? a.paths : [a.paths].filter(Boolean);
  return runJob(apkId, a.sign ? 'migrate-sign' : 'migrate', {
    source_id: a.source_id,
    paths,
    dest: a.dest || '',
    overwrite: a.overwrite !== false,
  }, onProgress);
});

register(T.decode, async ({ apkId, args: a, onProgress }) =>
  runJob(apkId, 'decode', { force: Boolean(a.force) }, onProgress));

register(T.buildSign, async ({ apkId, onProgress }) => runJob(apkId, 'build-sign', {}, onProgress));

register(T.verify, async ({ apkId, args: a, onProgress }) =>
  runJob(apkId, 'verify', { path: a.path || 'build/signed.apk' }, onProgress));

register(T.merge, async ({ apkId, onProgress }) => runJob(apkId, 'merge-sign', {}, onProgress));

register(T.patches, async ({ apkId, onProgress }) => runJob(apkId, 'apply-patches-sign', {}, onProgress));

register(T.search, async ({ apkId, args: a }) => jsonText(await apkAction({
  id: apkId,
  action: 'search',
  query: a.query,
  sub: a.sub || 'decoded',
  limit: Number(a.limit) || 200,
})));

register(T.patchSrc, async ({ apkId, args: a }) => {
  const r = await apkAction({
    id: apkId,
    action: 'patch-text',
    path: a.path,
    find: a.find,
    replace: a.replace || '',
    all: Boolean(a.all),
  });
  return `已修改 ${r.path}：命中 ${r.occurrences} 处，替换 ${r.replaced} 处，新大小 ${r.size} 字节，SHA-256 ${r.sha256}`;
});

register(T.patchLines, async ({ apkId, args: a }) => {
  const r = await apkAction({
    id: apkId,
    action: 'patch-lines',
    path: a.path,
    start: Number(a.start),
    end: Number(a.end),
    content: a.content || '',
    sha256: a.sha256 || '',
  });
  return `已替换 ${r.path} 第 ${r.startLine}-${r.endLine} 行（旧 ${r.oldLines} 行 → 新 ${r.newLines} 行），新大小 ${r.size} 字节，SHA-256 ${r.sha256}`;
});

register(T.zip, async ({ apkId, args: a, onProgress }) => {
  if (a.action === 'list') return jsonText(await apkAction({ id: apkId, action: 'zip-list', limit: 3000 }));
  if (a.action === 'extract') return runJob(apkId, 'zip-extract', { force: Boolean(a.force) }, onProgress);
  if (a.action === 'pack') {
    return runJob(apkId, 'zip-pack', { source: a.source || 'extracted', name: a.name || 'repacked.zip' }, onProgress);
  }
  throw new Error('apk_zip 的 action 只能是 list / extract / pack');
});

export async function executeApkTool(name, args, { apkId, onProgress } = {}) {
  const fn = HANDLERS.get(name);
  if (!fn) throw new Error(`不是 APK 工具：${name}`);
  const meta = await resolveApk(apkId);
  return fn({ apkId, meta, args: args || {}, onProgress });
}

export function apkMetaSummary(meta) {
  return {
    id: meta.id,
    name: meta.name,
    size: meta.size,
    sha256: meta.sha256,
    summary: meta.summary || null,
  };
}
