"""Read-only projection of the actual three catalogues. No positive claims for missing inputs."""
def capabilities(preview, sources, wardrobe, pool):
    def unique(seq):
        rows={r['id']:r for r in seq}
        if len(rows)!=len(seq):raise ValueError('ambiguous look id')
        return rows
    p=unique(preview); w=unique(wardrobe); a=unique(pool)
    visible={uid for uid,row in p.items() if row.get('sha256') and row['sha256']==sources[uid].get('sha256')}
    def live(uid):
        return uid in visible and uid in a and a[uid].get('source69')==p[uid]['sha256']
    looks=[]
    for uid,row in p.items():
        use=live(uid); won=[];failed=[]
        if use:
            line=a[uid]['marks']
            if len(line)!=len(pool):raise ValueError('shape mismatch')
            won=[b for b,c in zip(a,line) if uid!=b and c=='3' and live(b)]
            failed=[b for b in a[uid]['failed69'] if b!=uid and live(b)]
            if set(won)&set(failed):raise ValueError('conflicting pair evidence')
        studio=uid in visible and uid in w and not w[uid].get('donorOnly') and w[uid].get('sha256')==row.get('sha256')
        looks.append(dict(id=uid,preview=uid in visible,studio=studio,assembly=use,won=won,failed=failed))
    return dict(schema=1,looks=looks)
