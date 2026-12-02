# 抖音收藏表情下载器

适用于 Chrome、Edge 和 Firefox。打开右上角的小弹窗，预览、勾选并批量下载抖音网页版私信里的爱心收藏、GIF 标签页表情或网页上框选的图片。动图保存为 GIF，静态图保存为 PNG。

## 下载 v1.5.1

- [Edge 和 Chrome 版](https://github.com/Faramitas/douyin-emoji-downloader/releases/download/v1.5.1/douyin-sticker-downloader-edge-chrome-1.5.1.zip)
- [Firefox 版](https://github.com/Faramitas/douyin-emoji-downloader/releases/download/v1.5.1/douyin-sticker-downloader-firefox-1.5.1.zip)

## 安装

### Edge 和 Chrome 116 及更新版本

1. 解压「Edge-Chrome」版 ZIP。
2. 在 Edge 打开 `edge://extensions`，或在 Chrome 打开 `chrome://extensions`。开启「开发人员模式」，点击「加载解压缩的扩展」并选择含 `manifest.json` 的「抖音收藏表情下载器」文件夹。
3. 点击工具栏里的拼图图标，把「抖音收藏表情下载器」固定到右上角。

### Firefox 140 及更新版本

1. 打开 `about:debugging#/runtime/this-firefox`。
2. 点「临时载入附加组件」，选择 Firefox 版 ZIP。也可以解压后选择里面的 `manifest.json`。
3. 从工具栏的扩展菜单打开下载器。重启 Firefox 后需要重新临时载入。永久安装需要 Mozilla 签名。

## 使用

1. 点击扩展弹窗右上角的「打开抖音网页版」，在新标签页登录抖音。进入私信，在输入框旁打开表情面板，点击底部爱心切到收藏。带文字标签的面板可以切到「收藏」或「自定义表情」。
2. 保持收藏面板打开。点击右上角的扩展，选择「读取收藏」。扩展会读取识别到的收藏面板，并滚动加载该面板的表情。
3. 要抓取网页任意区域的图片，点「框选图片」，回到网页拖框。框住图片的可见部分即可。精选列表里的视频封面、带透明叠层的图片和带图片背景的卡片也可以框选。可以滚动后继续框选，再打开弹窗查看累计结果。框选图片会另存为「抖音框选图片.zip」。
4. 在预览中勾选要保存的表情，点击「下载 ZIP」一次保存整批 GIF 和 PNG。也可以选「逐张保存」，文件默认保存到浏览器下载目录下对应的文件夹。保持抖音标签页打开，关闭弹窗后转换会继续。

要读取爱心右边的 GIF 标签页，先点网页上的 GIF 图标，再打开扩展点「读取 GIF」。GIF 标签页和爱心收藏分开读取。GIF 标签页的打包文件名为「抖音GIF表情.zip」。

自动读取支持带文字标签的收藏面板，以及底部第三个图标为爱心的私信表情面板。框选可用在收藏区、GIF 标签页或抖音网页其他区域，下载前可以在预览里取消勾选。若图片链接过期，请保持抖音网页版打开，重新读取后再下载。图片在浏览器内完成转换。某张图片下载或转换失败时，可以在弹窗里查看原因。

GIF 支持每帧最多 256 色和全透明像素。WebP 动图转换后可能出现少量色差或半透明边缘变化。

GIF 编码使用 gifenc 1.0.3，ZIP 打包使用 fflate 0.8.2。许可证位于 `vendor` 文件夹。
