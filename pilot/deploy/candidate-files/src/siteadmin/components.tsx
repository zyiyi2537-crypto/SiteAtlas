import type { SiteContent, SiteProduct } from './defaults'

export function ProductCard({ product, link = false }: { product: SiteProduct; link?: boolean }) {
  return (
    <article className="sp-card" id={product.slug} data-reveal="">
      <figure className="sp-media" data-media={product.imageKind}>
        <img src={product.imageUrl} alt={product.imageAlt || product.name} loading="lazy" />
        {product.imageKind === 'virtual' ? <span className="sp-virtual-label">虚拟产品仅供浏览</span> : null}
      </figure>
      <div className="sp-card-body">
      <h3>{product.name}</h3>
      <p>{product.description}</p>
      <table className="sp-spec-table">
        <tbody>
          {product.specs.map((spec) => (
            <tr key={`${spec.label}-${spec.value}`}><th scope="row">{spec.label}</th><td>{spec.value}</td></tr>
          ))}
        </tbody>
      </table>
      {link ? <a className="sp-card-link" href="/products">查看规格</a> : <a className="sp-card-link" href="#compare">查看参数总览</a>}
      </div>
    </article>
  )
}

export function ProductGrid({ content, link = false }: { content: SiteContent; link?: boolean }) {
  return (
    <div className="sp-grid" data-grid="product-lines">
      {content.products.map((product) => <ProductCard key={product.slug} product={product} link={link} />)}
    </div>
  )
}
