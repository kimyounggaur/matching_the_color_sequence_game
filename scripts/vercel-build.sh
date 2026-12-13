#!/bin/sh
# Vercel 배포용: 올릴 파일을 public 폴더에 모은다.
# vendor/supabase.js 가 함께 올라오지 않았으면 npm 꾸러미(2.120.0)에서 꺼내 오고, 같은 파일인지 확인한다.
set -e
rm -rf public
mkdir -p public/vendor
for f in index.html teacher.html css js tools assets; do
  if [ -e "$f" ]; then cp -r "$f" public/; fi
done
if [ -f vendor/supabase.js ]; then
  cp vendor/supabase.js public/vendor/supabase.js
else
  curl -fsSL https://registry.npmjs.org/@supabase/supabase-js/-/supabase-js-2.120.0.tgz \
    | tar -xzO package/dist/umd/supabase.js > public/vendor/supabase.js
fi
echo "41d8bb734a812c41b876a55beb410fe817b5f3910effa2c0cae5199efdd1e474  public/vendor/supabase.js" | sha256sum -c -
