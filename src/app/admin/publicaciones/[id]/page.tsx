import Panel from '@/componentes/admin/Panel';

/* Detalle de una publicación. El id solo elige qué mostrar: los datos se
   piden después de iniciar sesión y los protege RLS. */
export default async function PaginaPublicacion({ params }: PageProps<'/admin/publicaciones/[id]'>) {
  const { id } = await params;
  return <Panel inicial="publicaciones" publicacionInicial={id} />;
}
