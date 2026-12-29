/** Answer the packaged app's Codex requests for two linked accounts. */
export const driveProgram = `
const accounts = [
  { link_id: 'personal', profile_email: 'home@example.com' },
  { link_id: 'work', profile_email: 'mara@example.com' }
];
const description = 'Choose a link_id from ' + JSON.stringify(accounts);
const file = 'doc_checkout_1';
const modified = '2026-07-12T00:00:00Z';
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line);
  if(id===undefined)return;
  const say=result=>console.log(JSON.stringify({id,result}));
  const answer=structuredContent=>say({content:[],structuredContent,isError:false});
  if(method==='initialize')return say({});
  if(method==='app/installed')return say({apps:[{id:'drive',runtimeName:'Google Drive',callable:true}]});
  if(method==='thread/start'){
    const app=params.config.apps.drive;
    if(!params.ephemeral||app.default_tools_enabled!==false||app.destructive_enabled!==false||Object.keys(app.tools).sort().join()!=='get_document_text,get_file_metadata,search')process.exit(9);
    return say({thread:{id:'t1'}});
  }
  if(method==='mcpServerStatus/list')return say({data:[{name:'codex_apps',tools:{
    'google_drive.search':{inputSchema:{properties:{link_id:{description}}}}
  }}]});
  const args=params.arguments;
  if(method!=='mcpServer/tool/call'||args.link_id!=='work')process.exit(9);
  if(params.tool==='google_drive.search'&&args.item_type==='document'&&args.best_effort_fetch===false&&args.special_filter_query_str.includes("'me' in owners")&&args.special_filter_query_str.includes('trashed = false')&&args.special_filter_query_str.includes('2026-07-01')&&args.special_filter_query_str.includes('2026-09-30'))return answer({results:[{id:file}]});
  if(params.tool==='google_drive.get_file_metadata'&&args.fileId===file)return answer({
    id:file,title:'Split checkout proposal',mime_type:'application/vnd.google-apps.document',
    created_time:modified,modified_time:modified,drive_id:null,
    permissions:[{role:'owner',type:'user',emailAddress:'mara@example.com'}]
  });
  if(params.tool==='google_drive.get_document_text'&&args.document_id===file)return answer({
    documentId:file,modified_time:modified,paragraphs:[{text:'Split one order across cards.'}]
  });
  process.exit(9);
});
`;
