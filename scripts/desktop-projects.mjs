import { portableProjects } from '../desktop/lib/portable-projects.mjs'
const [action, source, destination] = process.argv.slice(2)
console.log(await portableProjects(action, source, destination))
