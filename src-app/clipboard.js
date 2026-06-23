export function copyText(text, btn){
  navigator.clipboard.writeText(text||'').then(()=>{
    if (!btn) return;
    const old = btn.innerHTML; btn.textContent = 'Copied!';
    setTimeout(()=>btn.innerHTML = old, 1400);
  }).catch(()=>{});
}

export function downloadBlob(content, filename, mime){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], {type: mime}));
  a.download = filename;
  a.click();
}
