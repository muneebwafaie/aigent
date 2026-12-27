// Clerk's testing routes can log request URLs, response bodies and browser
// credentials on failure/teardown. Keep those diagnostics out of operator logs.
delete process.env.CLERK_TESTING_DEBUG;
for (const level of ['log', 'warn', 'error']) {
  const emit = console[level].bind(console);
  console[level] = (...values) => {
    if (values.some(value => typeof value === 'string' && value.includes('[Clerk Testing]'))) {
      emit('Clerk testing diagnostic withheld to protect session credentials.');
      return;
    }
    emit(...values.map(value => value instanceof Error ? 'Browser/provider error details withheld.' : value));
  };
}
