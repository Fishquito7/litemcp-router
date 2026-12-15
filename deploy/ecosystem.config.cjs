module.exports = {
  apps: [
    {
      name: "litemcp-router",
      script: "dist/cli.js",
      args: "--http --port 3088",
      cwd: __dirname + "/..",
      instances: 1, // Keep single instance so stateful MCP sessions & process pool stay unified
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      kill_timeout: 5000,
      env: {
        NODE_ENV: "production",
        PORT: 3088,
        HOST: "127.0.0.1",
        DEMO_LOCK_UPLOAD: "true",
        PAYLOAD_MAX_TOKENS: 2048,
        HF_ENDPOINT: "https://hf-mirror.com",
        PUBLIC_BASE_URL: "https://mcp.your-opc-domain.cn",
        ADMIN_USERNAME: "admin",
        ADMIN_PASSWORD: "CHANGE_ME_STRONG_PASSWORD",
        INVITE_CODE: ""
      }
    }
  ]
};
