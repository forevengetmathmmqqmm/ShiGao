import path from "node:path";
import { fileURLToPath } from "node:url";

// 以配置文件所在目录为项目根目录，确保别名与文件追踪路径不受启动目录影响。
const projectDir = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: projectDir,
  webpack: (config) => {
    // 将 @ 别名指向 src，与 tsconfig.json 中的 paths 保持一致。
    config.resolve.alias["@"] = path.join(projectDir, "src");
    return config;
  },
};

export default nextConfig;
