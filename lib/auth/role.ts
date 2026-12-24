export function getRoleDestination(role: string | null | undefined) {
  switch (role) {
    case "passenger":
      return "/passenger";
    case "driver":
      return "/driver";
    case "admin":
      return "/admin";
    default:
      return null;
  }
}
