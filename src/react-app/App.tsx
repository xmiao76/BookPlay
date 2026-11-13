import { BrowserRouter, Route, Routes } from "react-router";
import { AuthProvider, RequireAdmin, RequireAuth } from "./lib/auth";
import { AdminPage } from "./pages/AdminPage";
import { BookPage } from "./pages/BookPage";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PlayPage } from "./pages/PlayPage";

export default function App() {
	return (
		<BrowserRouter>
			<AuthProvider>
				<Routes>
					<Route path="/login" element={<LoginPage />} />
					<Route element={<RequireAuth />}>
						<Route path="/" element={<LibraryPage />} />
						<Route path="/books/:id" element={<BookPage />} />
						<Route path="/play/:id" element={<PlayPage />} />
						<Route element={<RequireAdmin />}>
							<Route path="/admin" element={<AdminPage />} />
						</Route>
					</Route>
					<Route path="*" element={<NotFoundPage />} />
				</Routes>
			</AuthProvider>
		</BrowserRouter>
	);
}
