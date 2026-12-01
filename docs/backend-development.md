# 后端开发与交付

后端使用 Node 24、Prisma 和 MySQL 8.0。API、生活 worker 和 Prisma CLI 共用仓库根目录的 `.env`。从 `.env.example` 复制一份，配置业务库 `DATABASE_URL`、独立测试库 `TEST_DATABASE_URL` 和 COS 的桶名、地域、SecretId、SecretKey。生产进程通过同一份受限权限的 EnvironmentFile 注入这些变量。移动端只配置 API 地址。

## 空库初始化

先创建 utf8mb4 的空业务库和一个名称以 wanpet_test 开头的隔离测试库，再执行：

```sh
npm ci
npm run db:generate
npm run db:validate
npm run db:deploy
npm run build:backend
npm run dev:server
```

新基线创建 InnoDB 表、外键、唯一约束、校验触发器和事务锁记录。`GET /v1/ready` 检查连接与迁移版本。API 和 worker 的运行账号按需应用 [表级授权](../ops/grant-runtime.sql)。部署前备份已存在的 MySQL 实例；空库初始化不导入旧玩家数据。

## 账号素材

玩家上传的图片、出生肖像、动作帧、GIF 和生成中间素材存入私有 COS，路径以 `wanpet-app/accounts/<accountId>/` 开头。服务端先校验请求账号和素材归属，再读取对象。数据库记录素材引用。离线测试可通过 `NODE_ENV=test` 和独立的 `PET_MEDIA_DIR` 使用本地素材目录。安装包仍包含启动图、字体与基础场景。

## 验收

运行 `npm run check:scaffold`、`npm run check:assets`、`npm run typecheck` 和 `npm test`。在单独的 MySQL 测试库应用相同基线，再运行 `npm run test:integration`。只有独立测试库允许回滚故障注入。数据库和对象存储参数只保存在服务端。
