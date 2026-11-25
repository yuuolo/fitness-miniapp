把微信后台「开发管理 → 开发设置 → 业务域名」下载的 MP_verify_xxxx.txt 原样放在本目录。
服务端会按根路径 /MP_verify_xxxx.txt 直出（见 index.js 的 VERIFY_DIR 路由），无需改 Caddy/nginx。
