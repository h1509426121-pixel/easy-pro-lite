// The same local file download for verified online and previously verified
// offline owners. No network, credentials, or storage writes.
export function downloadPersonalAccountBackup(text, filename='easy-pro-personal-training-backup.json'){
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}))
  try{
    const a=document.createElement('a')
    a.href=url;a.download=filename;a.click()
  }finally{setTimeout(()=>URL.revokeObjectURL(url),1000)}
}
