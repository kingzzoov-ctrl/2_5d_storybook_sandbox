# R2 763｜浏览器候选包的显式本地角色入口

**隔离工程件（I/E），不是上线。** [762 素材核验页](../preview/r2-browser/index.html)仍只提供按键触发的签图检查，网页不会自行寻找、开立或连接房间。默认构建仍只有核验页与签图；带 `--with-local-mount` 的离线产物额外提供一个启动页不引用的独立 ES 导出。

## 供受信装配者调用

- 从构建报告的 `mountEntry` 导入 `mountR2BrowserLocalActor('in-process-r2-browser-local-mount@1', { port, keyboard, roots })`。必须由宿主交付已经获授权的 [754 同步本地端口](R2-754-DAWN-CREEK-LOCAL-CONTROLS.md)、操作绑定与两个不同的 Three 区域根。区内采用 X/Y 地面、Z 高度，与 [757](R2-757-DAWN-CREEK-LOCAL-ACTOR.md) 一致。没有有效端口时不读图、不挂角色；入口也不接受角色 ID、地图、坐标或凭据弥补它。
- 模块导入是惰性的。显式使用时，只读取同源包内原始 PNG（有字节上限、超时、拒重定向和省略凭据），由 #744/#755 检查真实 SHA、清单和格式，再经 #758 原生接口解码。没通过的素材不拿默认/假图替代，也不接管输入。真脚底、输入和跨房按已接 #750/#754/#757 的当前本地端口，取消或关闭之后不留第二份角色。
- **没有**浏览器到 Node 的授权兑换、实时传输、断线恢复、默认入口、旧数据库、公开服务、完整地形、手机/GPU/玩家体验验收。Node VM 测试只用实编译的模块字节验证受信宿主给端口后的 CPU 路径；其受控同域 PNG／原生 API 夹具、同步的跨 realm 复制和内存数据库都不进产物。真正浏览器宿主需要另行实现并验证授权和异步回执。

## 离线复验

基线 `dd6c9f05a5dc3f9a3f957b7084d8be0830df806f`，Node 24.13.0，Vite 只读输入、`es2022`，不启动监听。

```bash
node scripts/build-r2-browser-candidate.mjs --check
node scripts/build-r2-browser-candidate.mjs --check --with-local-mount
for id in 244 744 750 754 755 757 758 762; do node tests/WS-FND-"$id"-*.test.ts || exit 1; done
node --experimental-vm-modules tests/WS-FND-763-r2-browser-local-mount.test.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json --pretty false
```

默认 5 文件、显式版 7 文件；两张 PNG 的原始 SHA 不变，独立挂接闭包包含既有控制和演员而不含服务器或默认入口。显式版按需可用 `--out-dir ABSOLUTE_NEW_TEMP_DIRECTORY --with-local-mount` 导出到全新临时目录，既有目的地拒绝覆盖。工程回归 50/50，含 #763 5/5：真实编译字节无启动副作用、签图人物挂载、真实身体从镇进入溪湾再返回、关闭及其他角色隔离；篡改 PNG、把挂接入口加入初始 HTML、移去导出或其既有控制闭包均被拒。TypeScript 95 条历史诊断，改前后逐字节相同。
