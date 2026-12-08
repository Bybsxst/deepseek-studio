# 前端补丁：WebAuthn 平台检测改用 Client Hints

> 本文件记录对**前端打包产物**的一处修改。前端源码不在本仓库内，
> 若日后重新构建，需把同样的改动应用到源码，否则问题会复发。

## 问题现象

在小米平板上用 Via 浏览器注册人脸解锁，报错：

```
浏览器无法与系统凭据存储通信：请以普通权限重启浏览器，并确认已设置 Windows Hello PIN。
```

两个症状同时出现：

1. 安卓平板上出现 Windows Hello 的文案 —— 平台被误判成桌面
2. 生物识别注册直接失败

## 根因

Via 浏览器开启「电脑/桌面模式」后会伪造 User-Agent 为
`Windows NT 10.0 ... Chrome/148`。

原实现只用 UA 字符串判断是否安卓：

```js
function Mn() { return /android/i.test(navigator.userAgent || "") }
```

于是平板被判成桌面，连带两个后果：

- **强制本机认证器的分支不执行**。安卓上 WebAuthn 的平台认证器就是系统屏幕锁，
  必须显式指定 `authenticatorAttachment: "platform"`；被判成桌面后不加这一条，
  浏览器转而去调用云通行密钥（Google Credential Manager）。
  国行小米没有这套服务 → 「无法与系统凭据存储通信」。
- **错误文案走 Windows 分支**，于是出现 Windows Hello 字样。

## 修复

改用 Chromium 的 Client Hints：`navigator.userAgentData.platform` 反映**真实系统**，
UA 伪装不影响它。不支持 Client Hints 的浏览器再回退到 UA 字符串。

```diff
- function Mn(){return/android/i.test(navigator.userAgent||"")}
+ function Mn(){
+   const a=navigator.userAgentData?.platform;
+   if(a)return/android/i.test(a);
+   return/android/i.test(navigator.userAgent||"")
+ }
```

压缩后（产物中的实际形态）：

```js
function Mn(){const a=navigator.userAgentData?.platform;if(a)return/android/i.test(a);return/android/i.test(navigator.userAgent||"")}
```

## 落到源码时的建议

打包产物中 `Mn()` 被多处调用（错误文案分支、注册参数、认证参数），
源码里应是一个统一的平台判定函数。重写时建议：

```ts
// src/lib/webauthn/platform.ts
export function isAndroid(): boolean {
  // Client Hints 优先：不受浏览器「桌面模式」伪造 UA 影响
  const platform = (navigator as any).userAgentData?.platform;
  if (typeof platform === 'string' && platform) {
    return /android/i.test(platform);
  }
  return /android/i.test(navigator.userAgent || '');
}

/** 诊断面板用：把两条判据都暴露出来，便于用户反馈时定位 */
export function platformInfo() {
  return {
    uaPlatform: (navigator as any).userAgentData?.platform ?? null,
    uaString: navigator.userAgent || '',
    resolvedAndroid: isAndroid(),
  };
}
```

> 排查这类问题时，让用户把 `platformInfo()` 的三行一起发回来，
> 比只看 UA 字符串可靠得多 —— 本次误判正是因为只信了 UA。

## 验证方式

1. Via 浏览器菜单把 UA 切回默认（手机版），注册应成功
2. 保持「电脑模式」，修复后 `isAndroid()` 仍应返回 `true`，
   强制本机认证器分支照常执行
3. 桌面 Chrome / Edge 上 `isAndroid()` 返回 `false`，走 Windows Hello / Face ID 分支

---

内容由 AI 生成
