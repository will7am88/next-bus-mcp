module.exports = {
  apps: [{
    name: "next-bus-mcp",
    script: "./dist/http.js",
    cwd: "/home/webuser/sites/next-bus-mcp",
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    watch: false,
    max_memory_restart: "300M",
    env: {
      NODE_ENV: "production",
      PORT: 3038,
      HOST: "127.0.0.1",
      MCP_ALLOWED_HOSTS: "next-bus.uk,www.next-bus.uk",
      NEXTBUS_ALLOW_LOCALHOST: "1",
      NEXTBUS_BASE_URL: "http://127.0.0.1:3007"
    }
  }]
};
