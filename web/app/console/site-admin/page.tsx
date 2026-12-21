'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { SiteAdminApp } from '@/components/console/site-admin';

export default function SiteAdminPage() {
  const [slug, setSlug] = useState('');
  const [searchReady, setSearchReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setSlug(params.get('slug') || '');
    setSearchReady(true);
  }, []);

  if (!searchReady) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <LoaderCircle
            aria-hidden="true"
            className="animate-spin"
            size={20}
          />
          <span>正在打开站点后台…</span>
        </div>
      </main>
    );
  }

  // 阶段 4 由 nginx 将 /sites/<slug>/admin 重写到 /console/site-admin/?slug=<slug>；本批不改 nginx。
  return <SiteAdminApp slug={slug} />;
}
