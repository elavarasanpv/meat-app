-- A photo of each rider, put up by the admin only (riders see it on their
-- profile but cannot change it). Stored like shop logos: the path of the
-- picture in the images bucket. Empty until the admin adds one.
alter table delivery_partners add column if not exists photo_path text;
