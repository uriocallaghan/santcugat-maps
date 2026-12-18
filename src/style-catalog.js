// El visor necessita els colors i els shaders de totes les làmines abans de dibuixar.
const files = import.meta.glob('./estils/*.js', { import: 'default', eager: true });
export default Object.keys(files).sort().map(key => files[key]).filter(style => style?.id);
