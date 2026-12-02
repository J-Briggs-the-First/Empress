// Minimal test harness for `gjs -m`.
let failures = 0, passes = 0;

export function eq(actual, expected, name) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) {
        passes++;
    } else {
        failures++;
        printerr(`FAIL ${name}\n  expected: ${e}\n  actual:   ${a}`);
    }
}

export function done(suite) {
    print(`${suite}: ${passes} passed, ${failures} failed`);
    if (failures > 0)
        imports.system.exit(1);
}
