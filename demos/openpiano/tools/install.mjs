// One-time, offline-capable importer. Only data from the selected OpenPiano tree is read.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { FLACDecoder } from '@wasm-audio-decoders/flac'

const revision = 'fd63b7a01c65d2092565641944ad454b2d78f7a4'
const local = process.argv[2] && path.resolve(process.argv[2])
process.chdir(path.join(import.meta.dirname, '..'))
const repo = local || 'build/openpiano'
if (!local) {
    fs.mkdirSync(repo, { recursive: true })
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'inherit' })
    git('init', '-q')
    if (!fs.existsSync(repo + '/public/music/grand/mechanics.flac')) {
        git('fetch', '--depth=1', 'https://github.com/qiao/openpiano.git', revision)
    }
    git('restore', '--source=' + revision, '--', 'public/music')
}

const source = path.join(repo, 'public/music')
const files = fs.readdirSync(path.join(source, 'grand')).filter(name => name.endsWith('.flac')).sort()
if (files.length !== 550) throw Error('Expected the complete OpenPiano FLAC bank.')
for (const dir of ['assets/grand', 'assets/classics']) fs.mkdirSync(dir, { recursive: true })
for (const {path: file} of JSON.parse(fs.readFileSync('music/catalogue.json'))) {
    if (!fs.existsSync('music/' + file)) fs.copyFileSync(path.join(source, file), 'assets/' + file)
}

const decoder = new FLACDecoder()
await decoder.ready
let total = 0
for (const [i, name] of files.entries()) {
    const flac = fs.readFileSync(path.join(source, 'grand', name))
    const {channelData, samplesDecoded: n, sampleRate, bitDepth, errors} = await decoder.decodeFile(flac)
    if (errors.length || !n || channelData.length !== 2 || sampleRate !== 48000 || bitDepth !== 16) {
        throw Error('Unsupported or invalid recording ' + name)
    }
    const wav = Buffer.alloc(44 + 4 * n)
    wav.write('RIFF')
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(2, 22)
    wav.writeUInt32LE(48000, 24)
    wav.writeUInt32LE(192000, 28)
    wav.writeUInt16LE(4, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(n * 4, 40)
    const [l, r] = channelData
    for (let k = 0; k < n; k++) {
        wav.writeInt16LE(Math.round(l[k] * 32767), 44 + k * 4)
        wav.writeInt16LE(Math.round(r[k] * 32767), 46 + k * 4)
    }
    // FLAC STREAMINFO contains the MD5 of the original interleaved little-endian PCM.
    if (!createHash('md5').update(wav.subarray(44)).digest().equals(flac.subarray(26, 42))) {
        throw Error('PCM verification failed for ' + name)
    }
    fs.writeFileSync('assets/grand/' + name.replace('.flac', '.wav'), wav)
    total += n
    if ((i + 1) % 50 === 0) console.log((i + 1) + ' / ' + files.length + ' recordings verified')
}
decoder.free()
fs.writeFileSync('assets/bank.json', JSON.stringify({revision, frames: total, files: files.length}))
console.log('OpenPiano is ready. Run nidium index.nml from the demo folder.')
