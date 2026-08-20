# 地推客户信息收集系统

一个**零依赖、可直接上云**的地推获客工具：手机/电脑都能打开，填写「姓名 + 手机号」即可提交，数据自动存入数据库；后台可看统计、可搜索、可**一键导出 CSV**。

## 功能
- 响应式提交页（手机/电脑通用，大按钮、输入即校验）
- 真实数据库（SQLite 文件 `data/leads.db`，零配置）
- 后台统计：累计 / 今日 / 近 7 天 / 独立手机号，近 30 天趋势图
- 客户列表：按姓名或手机号搜索、分页
- 一键导出 CSV（带 UTF-8 BOM，Excel 直接打开中文不乱码）
- 后台密码保护（默认 `Yws123456`，建议修改）

## 本地运行
需要 Node.js ≥ 22.5（已内置 SQLite）。

```bash
npm start
# 或
node --experimental-sqlite server.js
```

- 提交页： http://localhost:3000/
- 后台管理： http://localhost:3000/admin

> 提示：手机与电脑在同一局域网时，用电脑的内网 IP（如 http://192.168.x.x:3000/）即可在手机上访问。

## 修改管理员密码
两种方式（推荐用环境变量，避免改代码）：
1. 启动前设置环境变量：`ADMIN_PASSWORD=你的密码 node --experimental-sqlite server.js`
2. 或直接改 `server.js` 里的 `ADMIN_PASSWORD` 默认值。

## 上线到云端（任何手机/电脑联网可访问）
本系统需要后端 + 数据库，**CloudStudio 仅支持纯静态站，无法托管**。请用支持 Node 的平台部署（任选其一）：

### 方式 A：Render 一键部署（最简单，免费）
1. 把本目录推到你的 GitHub 仓库。
2. 在 Render 新建 **Blueprint**，选择该仓库（已附带 `render.yaml`）。
3. 在环境变量里设置 `ADMIN_PASSWORD`（不设置则用默认 `Yws123456`）。
4. 部署完成后获得一个公网网址，手机/电脑访问即可。

> 注：Render 免费版空闲后会休眠（再次访问自动唤醒，约几十秒）；SQLite 文件在实例重启后会重置，正式长期使用建议挂载磁盘或换用云数据库。

### 方式 B：Railway / Fly.io / 任意 VPS
本质都是运行 `node --experimental-sqlite server.js`，监听 `PORT` 环境变量即可。

## 接口说明
| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/leads` | 提交客户 `{name, phone, source?}` |
| POST | `/api/login` | 管理员登录 `{password}` |
| POST | `/api/logout` | 退出登录 |
| GET  | `/api/stats` | 统计数据（需登录） |
| GET  | `/api/leads?q=&page=` | 客户列表（需登录） |
| GET  | `/api/export` | 导出 CSV（需登录） |

## 文件结构
```
server.js         后端服务（零依赖）
public/index.html 提交页（手机/电脑通用）
public/admin.html 后台统计 / 导出页
render.yaml       Render 一键部署配置
data/leads.db     SQLite 数据库（自动创建）
```
