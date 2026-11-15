# Particle Field · 手势粒子

打开页面后可以移动鼠标、触屏拖动，或在底部点选粒子形态和动作。按住画布可以把粒子汇聚到指针。键盘方向键移动，`1` 汇聚，`2` 爆散，`Q` 切换形态。

点击「开启摄像头」并授权后，移动手掌可操控粒子，捏合拇指与食指可汇聚，握拳可爆散，只伸食指可切换形态。切换一次后先放下食指，再伸出以切换下一次。摄像头画面在当前浏览器中处理。

首次开启时会显示模型下载进度。下载失败时，浏览器会尝试从 jsDelivr 下载相同版本的模型；摄像头画面不会发送到该服务。如果在聊天软件内打不开摄像头，可以把链接复制到 Safari 或 Chrome。

## 本机预览

解压后在 `particle-field` 目录打开 PowerShell，运行下面的命令。需要电脑上已安装 Python。

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

在浏览器打开 `http://127.0.0.1:8765/`。使用完可回到 PowerShell 按 `Ctrl+C` 关闭预览。

## 公网部署

把目录内的 `index.html`、`style.css`、`app.js`、`gesture-loader.js` 和完整的 `vendor/` 上传到站点目录。配置 HTTPS 后，访客就可以用浏览器访问。摄像头需要 HTTPS 或本机的 `localhost` / `127.0.0.1`。

以下是 Caddy 配置示例，域名和目录请替换为自己的值。

```caddyfile
particles.example.com {
    root * /var/www/particle-field
    file_server
}
```

## 第三方组件

- `vendor/three/` 包含 Three.js r160，采用 MIT 许可。
- `vendor/hands/` 包含 MediaPipe Hands 0.4.1675469240，采用 Apache 2.0 许可。
