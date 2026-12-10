function proxyHops(env = process.env) {
  const value = env.TRUST_PROXY ?? (env.VERCEL === '1' ? '1' : '0');
  if (value !== '0' && value !== '1') throw new Error('TRUST_PROXY must be 0 or 1');
  return Number(value);
}

module.exports = { proxyHops };