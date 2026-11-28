/** The signed-in user as the server layout hands it to the client shell. */
export interface SessionUserLite {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
}
