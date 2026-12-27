// Only the child CLI sees this lookup failure. The test proxy resolves the real hosts.
const dns = require('node:dns')
const original = dns.lookup
dns.lookup = function (host, ...args) {
  if (host === 'github.com' || host === 'release-assets.githubusercontent.com' || host === 'objects.githubusercontent.com') {
    console.error('Fixture denied direct connection to ' + host)
    return process.nextTick(args.at(-1), Object.assign(new Error('proxy required'), { code: 'EHOSTUNREACH' }))
  }
  return original.call(this, host, ...args)
}
