/**
 * 探针用的一次性监听者（`verify-port-owner.mjs` 的子进程）。
 *
 * 为什么单独一个文件：规则不许在命令行里塞多行代码（引号/转义在 zsh/bash/PS 之间会被吃掉一层），
 * 而探针需要一个**真进程**占住端口，才能验"被占 ⇒ EADDRINUSE ⇒ 能读到占用者"。
 *
 * 用法：node pack/sea/probe-listener.mjs <port>
 * 输出：`listening <port>`（探针靠这一行判断"已经绑上了"）
 */
import net from 'node:net'

const port = Number(process.argv[2])
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('usage: node probe-listener.mjs <port>')
  process.exit(2)
}

const srv = net.createServer((socket) => socket.end('ok\n'))
srv.once('error', (e) => {
  console.error(`listen failed: ${e?.code ?? e}`)
  process.exit(1)
})
srv.listen(port, '127.0.0.1', () => console.log(`listening ${port}`))

// 探针杀掉父进程/发信号时干净退出（Windows 下 Ctrl-Break、SIGTERM 都会走到这里）
for (const sig of ['SIGTERM', 'SIGINT', 'SIGBREAK']) {
  process.on(sig, () => srv.close(() => process.exit(0)))
}
