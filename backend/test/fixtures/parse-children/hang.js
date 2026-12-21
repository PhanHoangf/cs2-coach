require('fs').writeFileSync(process.env.TEST_PID_FILE, String(process.pid));
while (true) {}
