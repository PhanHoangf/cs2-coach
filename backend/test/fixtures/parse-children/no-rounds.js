const data = { version: Number(process.env.TEST_MATCH_DATA_VERSION), demoId: process.argv[3], rounds: [] };
process.send({ ok: true, data }, () => process.exit(0));
