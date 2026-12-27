'use strict';

const path = require('node:path');
// Reporter stdout carries just one JSON record. Child output is diagnostic only.
module.exports = async function* (events) {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    for await (const { type, data } of events) {
        if (type === 'test:stdout' || type === 'test:stderr') {
            process.stderr.write(data.message);
        }
        if (type !== 'test:pass' && type !== 'test:fail') continue;
        console.error(type, data.name, data.details.error || '');
        // Node emits a file placeholder when no tests are registered.
        if (data.details.type === 'suite' || !data.file ||
            (data.nesting === 0 && path.resolve(data.name) === path.resolve(data.file))) continue;
        if (data.skip === true || typeof data.skip === 'string' ||
            data.todo === true || typeof data.todo === 'string') counts.skipped++;
        else if (type === 'test:pass') counts.passed++;
        else counts.failed++;
    }
    yield JSON.stringify(counts);
};
