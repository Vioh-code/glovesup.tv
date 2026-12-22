// Secrets the app needs before it may start (F-A2).
// Errors name the variable, never its value.

const MIN_SECRET_CHARS = 32;

function loadConfig(env) {
  const problems = [];

  const sessionSecret = env.SESSION_SECRET;
  if (typeof sessionSecret !== 'string' || sessionSecret.length < MIN_SECRET_CHARS) {
    problems.push(`SESSION_SECRET must be set, at least ${MIN_SECRET_CHARS} characters`);
  }

  if (problems.length) throw new Error(`${problems.join('; ')}.`);

  return { sessionSecret, isProduction: env.NODE_ENV === 'production' };
}

module.exports = { loadConfig };
