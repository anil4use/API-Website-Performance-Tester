/** URL.hostname is canonicalized by the WHATWG URL parser before classification. */
function addressScope(hostname) {
  let host = hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'')
  const mapped = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(host)
  if (mapped) {
    const high = parseInt(mapped[1],16), low = parseInt(mapped[2],16)
    host = [high>>8,high&255,low>>8,low&255].join('.')
  }
  if (/^169\.254\./.test(host) || ['100.100.100.200','metadata.google.internal','metadata.goog','fd00:ec2::254'].includes(host)) return 'blocked'
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host)) return 'local'
  if (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
      host === '::' || (host.includes(':') && /^(?:f[cd]|fe[89ab])/.test(host))) return 'private'
  return 'public'
}
module.exports = { addressScope }
