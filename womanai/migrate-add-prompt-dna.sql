-- Migration: add prompt_dna column to womanai handsome_images (name-badge feature, mirroring nanrenbao)
-- Run against letmetryai database on lws before deploying the womanai appreciate.html name badge.
--
-- 与男人宝 beauty_images.prompt_dna 同构：
--   1. 列名/类型一致（JSON NULL），前端 exp-naming 风格解析 subject 字段。
--   2. 向后兼容：默认 NULL，老图不受影响；解析不出规范人物名的图不显示角标。
--   3. 可回滚：DROP COLUMN prompt_dna（数据仅 this 列，无外键/索引依赖）。

ALTER TABLE handsome_images
    ADD COLUMN prompt_dna JSON DEFAULT NULL COMMENT 'Character DNA JSON: subject=名字（出处）reinterpret, non-real-person';

-- 验证：确认列已加（应返回一行 prompt_dna）
-- SELECT COLUMN_NAME FROM information_schema.COLUMNS
--  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'handsome_images' AND COLUMN_NAME = 'prompt_dna';
