import { createHash } from 'node:crypto';

// Model a Git server's immutable content ids independently of the client.
export function gitObjects() {
  const contents = new Map();
  return {
    tree(files) {
      return Object.entries(files).map(([path, text]) => {
        const sha = createHash('sha1')
          .update('blob ' + Buffer.byteLength(text) + '\0')
          .update(text)
          .digest('hex');
        contents.set(sha, text);
        return { type: 'blob', path, sha, size: Buffer.byteLength(text) };
      });
    },
    blob(sha) {
      return {
        encoding: 'base64',
        content: Buffer.from(contents.get(sha)).toString('base64'),
      };
    },
  };
}
