/**
 * Tiny LDAPv3 fake for Group Mapping discovery tests. Speaks bind, search, unbind.
 * Never used by the application.
 */
import net from 'node:net';
import {
  TAG,
  encodeBindResponse,
  encodeSearchResultDone,
  encodeSearchResultEntry,
  readInteger,
  readString,
  readTlv,
} from '../../src/ldapBer.mjs';
import { freePort } from './preflightServer.mjs';

function parseRequest(buffer) {
  const outer = readTlv(buffer, 0);
  if (!outer) return null;
  const idTlv = readTlv(outer.value, 0);
  const op = idTlv ? readTlv(outer.value, idTlv.next) : null;
  if (!idTlv || !op) return null;
  const request = { messageId: readInteger(idTlv), tag: op.tag, bindDn: '', password: '', baseDn: '', bytes: outer.next };
  if (op.tag === TAG.BIND_REQUEST) {
    const version = readTlv(op.value, 0);
    const dn = version ? readTlv(op.value, version.next) : null;
    const secret = dn ? readTlv(op.value, dn.next) : null;
    request.bindDn = readString(dn);
    request.password = secret ? Buffer.from(secret.value).toString('utf8') : '';
  }
  if (op.tag === TAG.SEARCH_REQUEST) {
    const base = readTlv(op.value, 0);
    request.baseDn = readString(base);
  }
  return request;
}

export async function startFakeLdap({
  bindDn = 'uid=bind,cn=users,cn=accounts,dc=example,dc=com',
  password = 'bind-secret',
  namingContext = 'dc=example,dc=com',
  usersDn = 'cn=users,cn=accounts,dc=example,dc=com',
  vendorName = 'FreeIPA',
  groups = [
    {
      dn: 'cn=admins,cn=groups,cn=accounts,dc=example,dc=com',
      attributes: { objectClass: ['top', 'groupOfNames'], cn: ['admins'] }
    }
  ],
  extraContainers = []
} = {}) {
  const requests = [];
  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length) {
        const parsed = parseRequest(buffer);
        if (!parsed) break;
        buffer = buffer.subarray(parsed.bytes);
        requests.push({ tag: parsed.tag, bindDn: parsed.bindDn, baseDn: parsed.baseDn });
        if (parsed.tag === TAG.BIND_REQUEST) {
          const ok = parsed.bindDn === bindDn && parsed.password === password;
          socket.write(encodeBindResponse(parsed.messageId, ok ? 0 : 49, ok ? '' : 'invalid credentials'));
        } else if (parsed.tag === TAG.SEARCH_REQUEST) {
          const replies = [];
          if (!parsed.baseDn) {
            replies.push(encodeSearchResultEntry(parsed.messageId, '', {
              namingContexts: [namingContext, 'cn=accounts,dc=example,dc=com'],
              defaultNamingContext: [namingContext],
              vendorName: [vendorName]
            }));
          } else if (usersDn && parsed.baseDn.toLowerCase() === usersDn.toLowerCase()) {
            replies.push(encodeSearchResultEntry(parsed.messageId, usersDn, {
              objectClass: ['top', 'organizationalUnit'],
              ou: ['users']
            }));
          } else {
            extraContainers.forEach((dn) => {
              replies.push(encodeSearchResultEntry(parsed.messageId, dn, {
                objectClass: ['top', 'organizationalUnit'],
                ou: [dn.split(',')[0].replace(/^ou=/i, '')]
              }));
            });
            groups
              .filter((entry) => !parsed.baseDn || entry.dn.toLowerCase().endsWith(parsed.baseDn.toLowerCase()) || parsed.baseDn === namingContext || entry.dn.toLowerCase().includes(parsed.baseDn.toLowerCase()))
              .forEach((entry) => {
                replies.push(encodeSearchResultEntry(parsed.messageId, entry.dn, entry.attributes));
              });
          }
          const missingBase = parsed.baseDn
            && parsed.baseDn.toLowerCase() !== namingContext.toLowerCase()
            && parsed.baseDn.toLowerCase() !== String(usersDn || '').toLowerCase()
            && replies.length === 0;
          replies.push(encodeSearchResultDone(parsed.messageId, missingBase ? 32 : 0));
          socket.write(Buffer.concat(replies));
        } else if (parsed.tag === TAG.UNBIND_REQUEST) {
          socket.end();
        }
      }
    });
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    port,
    url: `ldap://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}
