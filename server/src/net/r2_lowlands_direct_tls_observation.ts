/** Native positive direct TLS observation, not a listener, an issuer or a
 * replacement for the genuine service's secureConnection-to-session registry. */
import { TLSSocket } from 'node:tls';

export function isOriginalDirectTlsHttp1Socket(socket:unknown):socket is TLSSocket {
  try{
    if(!(socket instanceof TLSSocket)||socket.encrypted!==true||
        socket.destroyed||!socket.readable||!socket.writable)return false;
    const version=TLSSocket.prototype.getProtocol.call(socket),alpn=socket.alpnProtocol;
    // A duplex stream and the encrypted flag do not prove a completed handshake.
    // Node reports null ALPN until completion; false is a real no-ALPN result.
    return (version==='TLSv1.2'||version==='TLSv1.3')&&(alpn==='http/1.1'||alpn===false);
  }catch{return false;}
}
