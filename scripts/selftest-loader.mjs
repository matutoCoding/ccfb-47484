// Node 自测专用模块钩子:
//  1. 为无扩展名的相对导入补 .ts(业务代码按 bundler 风格编写)
//  2. 把 src/db.ts 重定向到纯 Node 桩(uid 计数器 + IndexedDB 占位),避免引入 DOM
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

const here = fileURLToPath(new URL('.', import.meta.url));
const stubUrl = pathToFileURL(here + '.tmp/db-stub.ts').href;

export async function resolve(specifier, context, nextResolve) {
  const resolvedBase = specifier.startsWith('.') ? new URL(specifier, context.parentURL).pathname.replace(/\\/g, '/') : specifier;
  if (resolvedBase.endsWith('/src/db') || resolvedBase.endsWith('/src/db.ts')) {
    return { url: stubUrl, shortCircuit: true };
  }
  if (specifier.startsWith('.')) {
    const pathPart = specifier.split('?')[0];
    if (!/\.[a-zA-Z0-9]+$/.test(pathPart)) {
      const candidate = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
  }
  return nextResolve(specifier, context);
}
