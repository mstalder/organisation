// Version des laufenden Deployments. Ein offener Tab mit einer älteren Version lädt sich damit neu (siehe useAppData).
export function GET() {
  return Response.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
