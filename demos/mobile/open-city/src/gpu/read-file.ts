/* A file of the game, whole */
export function readFile(path: string): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => File.read(path, (error, content) => error ? reject(new Error(`${path}: ${error}`)) : resolve(content as ArrayBuffer)));
}
