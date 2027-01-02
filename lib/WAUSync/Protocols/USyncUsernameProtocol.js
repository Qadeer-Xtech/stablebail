import { assertNodeErrorFree } from '../../WABinary/index.js';
import { USyncUser } from '../USyncUser.js';
export class USyncUsernameProtocol {
    constructor() {
        this.name = 'username';
    }
    getQueryElement() {
        return {
            tag: 'username',
            attrs: {}
        };
    }
    getUserElement(user) {
        void user;
        return null;
    }
    parser(node) {
        if (node.tag === 'username') {
            assertNodeErrorFree(node);
            // the binary decoder returns raw text as a Buffer, not a string;
            // an empty <username> means the user has none
            if (node.content instanceof Uint8Array) {
                return Buffer.from(node.content).toString('utf-8') || null;
            }
            return typeof node.content === 'string' ? node.content || null : null;
        }
        return null;
    }
}
