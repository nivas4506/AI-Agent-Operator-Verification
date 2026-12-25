FROM node:26-alpine
WORKDIR /app
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
COPY apps/console/index.html ./index.html
EXPOSE 80
CMD ["node", "-e", "const http=require('node:http'),fs=require('node:fs'),api=process.env.API_URL||'http://localhost:4000',html=fs.readFileSync('/app/index.html','utf8').replaceAll('http://localhost:4000',api),port=Number(process.env.PORT||80);http.createServer((_,r)=>{r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});r.end(html);}).listen(port,'0.0.0.0');"]
