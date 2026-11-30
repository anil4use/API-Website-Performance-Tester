const dns = require('node:dns')
const { addressScope } = require('./address-scope.js')

function guardedLookup(allowLocal) {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all:true }, (error, addresses) => {
      if (error) return callback(error)
      for (const {address} of addresses) {
        const scope = addressScope(address)
        if (scope === 'blocked' || (!allowLocal && scope !== 'public')) return callback(new Error('Resolved address is outside the permitted scope'))
      }
      if (!addresses.length) return callback(new Error('No target address'))
      if (options.all) callback(null, addresses)
      else callback(null,addresses[0].address,addresses[0].family)
    })
  }
}
module.exports = { guardedLookup }
